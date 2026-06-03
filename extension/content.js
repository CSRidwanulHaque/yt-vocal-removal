/**
 * VocalCut content.js
 * Injected into every youtube.com/watch page.
 * Responsibilities:
 *  - Mute/unmute the YT video element
 *  - Inject a hidden <audio> element playing the clean stem
 *  - Keep clean audio in sync with YT video (play/pause/seek)
 *  - Report current video time back to popup on request
 */

(function () {
  'use strict';

  let cleanAudio = null;       // <audio> element for the processed stem
  let syncInterval = null;
  let currentJobId = null;
  const SERVER = 'http://localhost:8765';
  const SYNC_THRESHOLD = 0.4;  // seconds drift before hard-resync

  // ── Helpers ────────────────────────────────────────────────────────────────

  function getVideoEl() {
    return document.querySelector('video.html5-main-video') ||
           document.querySelector('video');
  }

  function muteVideo() {
    const v = getVideoEl();
    if (v) { v.muted = true; v.dataset.vcMuted = '1'; }
  }

  function unmuteVideo() {
    const v = getVideoEl();
    if (v && v.dataset.vcMuted === '1') {
      v.muted = false;
      delete v.dataset.vcMuted;
    }
  }

  function createCleanAudio(jobId) {
    removeCleanAudio();
    currentJobId = jobId;

    cleanAudio = document.createElement('audio');
    cleanAudio.src = `${SERVER}/stream/${jobId}`;
    cleanAudio.preload = 'auto';
    cleanAudio.style.display = 'none';
    cleanAudio.id = 'vc-clean-audio';
    document.body.appendChild(cleanAudio);
    return cleanAudio;
  }

  function removeCleanAudio() {
    if (cleanAudio) {
      cleanAudio.pause();
      cleanAudio.src = '';
      cleanAudio.remove();
      cleanAudio = null;
    }
    stopSync();
    currentJobId = null;
  }

  // ── Sync engine ────────────────────────────────────────────────────────────

  function startSync() {
    stopSync();
    const vid = getVideoEl();
    if (!vid || !cleanAudio) return;

    // Mirror initial state
    cleanAudio.currentTime = vid.currentTime;
    if (!vid.paused) cleanAudio.play().catch(() => {});

    // Event mirrors
    vid.addEventListener('play',   onVidPlay);
    vid.addEventListener('pause',  onVidPause);
    vid.addEventListener('seeked', onVidSeeked);
    vid.addEventListener('ended',  onVidEnded);

    // Drift correction every 2s
    syncInterval = setInterval(() => {
      if (!cleanAudio || !vid) return;
      const drift = Math.abs(cleanAudio.currentTime - vid.currentTime);
      if (drift > SYNC_THRESHOLD) {
        cleanAudio.currentTime = vid.currentTime;
      }
    }, 2000);
  }

  function stopSync() {
    clearInterval(syncInterval);
    syncInterval = null;
    const vid = getVideoEl();
    if (vid) {
      vid.removeEventListener('play',   onVidPlay);
      vid.removeEventListener('pause',  onVidPause);
      vid.removeEventListener('seeked', onVidSeeked);
      vid.removeEventListener('ended',  onVidEnded);
    }
  }

  function onVidPlay()  { cleanAudio?.play().catch(() => {}); }
  function onVidPause() { cleanAudio?.pause(); }
  function onVidEnded() { cleanAudio?.pause(); }
  function onVidSeeked() {
    const vid = getVideoEl();
    if (cleanAudio && vid) cleanAudio.currentTime = vid.currentTime;
  }

  // ── Volume control ─────────────────────────────────────────────────────────

  function setCleanVolume(v) {
    if (cleanAudio) cleanAudio.volume = Math.max(0, Math.min(1, v));
  }

  // ── Message handler ────────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

    if (msg.type === 'VC_GET_VIDEO_INFO') {
      const vid = getVideoEl();
      sendResponse({
        title:       document.title.replace(' - YouTube', ''),
        url:         window.location.href,
        videoId:     new URL(window.location.href).searchParams.get('v'),
        currentTime: vid?.currentTime ?? 0,
        duration:    vid?.duration    ?? 0,
        paused:      vid?.paused      ?? true,
      });
      return true;
    }

    if (msg.type === 'VC_START_PLAYBACK') {
      // Called when job is done — inject clean audio and start sync
      muteVideo();
      const audio = createCleanAudio(msg.jobId);

      audio.addEventListener('canplay', () => {
        startSync();
        sendResponse({ ok: true });
      }, { once: true });

      audio.addEventListener('error', (e) => {
        sendResponse({ ok: false, error: 'Audio load failed' });
      }, { once: true });

      return true; // keep channel open for async sendResponse
    }

    if (msg.type === 'VC_STOP_PLAYBACK') {
      removeCleanAudio();
      unmuteVideo();
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === 'VC_SET_VOLUME') {
      setCleanVolume(msg.volume);
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === 'VC_GET_STATUS') {
      const vid = getVideoEl();
      sendResponse({
        active:      !!cleanAudio,
        jobId:       currentJobId,
        currentTime: vid?.currentTime ?? 0,
        duration:    vid?.duration    ?? 0,
        paused:      vid?.paused      ?? true,
        volume:      cleanAudio?.volume ?? 1,
      });
      return true;
    }

    if (msg.type === 'VC_SEEK') {
      const vid = getVideoEl();
      if (vid) vid.currentTime = msg.time;
      if (cleanAudio) cleanAudio.currentTime = msg.time;
      return true;
    }
  });

  // ── Auto-restore on page load ──────────────────────────────────────────────
  // If popup stored an active job for this video, restore it
  chrome.storage.local.get(['vc_active_job'], (result) => {
    const job = result.vc_active_job;
    if (!job) return;

    const currentVideoId = new URL(window.location.href).searchParams.get('v');
    if (job.videoId !== currentVideoId) return;
    if (job.status !== 'done') return;

    // Restore muted+synced playback automatically
    muteVideo();
    createCleanAudio(job.jobId);
    // Wait for video to be ready
    const vid = getVideoEl();
    if (vid) {
      const tryStart = () => {
        if (vid.readyState >= 2) {
          startSync();
        } else {
          vid.addEventListener('canplay', startSync, { once: true });
        }
      };
      tryStart();
    }
  });

  // Clean up if user navigates away (YT is SPA)
  window.addEventListener('yt-navigate-start', () => {
    removeCleanAudio();
    unmuteVideo();
  });

})();
