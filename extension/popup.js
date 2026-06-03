'use strict';

const SERVER = 'http://localhost:8765';
const $ = id => document.getElementById(id);

let selectedBe   = 'directml';
let currentTab   = null;
let currentVideo = null;   // { videoId, title, url }
let playerTick   = null;

const BE_NOTES = {
  cuda:     '<b>NVIDIA / CUDA</b> — fastest. ~10–20s for a 3-min song.',
  directml: '<b>AMD / DirectML</b> — ONNX + DirectML provider. Any DirectX 12 GPU. ~40–90s on AMD APUs.',
  cpu:      '<b>CPU</b> — universal fallback. Works everywhere. ~2–4 min per song.',
};
const BE_ACTIVE = {
  cuda:     'active-nv',
  directml: 'active-amd',
  cpu:      'active-cpu',
};

// ── Server health ─────────────────────────────────────────────────────────────
async function checkServer() {
  try {
    const r = await fetch(`${SERVER}/health`, { signal: AbortSignal.timeout(3000) });
    const d = await r.json();
    $('led').className = 'led on';
    $('srvTxt').textContent = `online · ${d.backend || 'ready'}`;
    return true;
  } catch {
    $('led').className = 'led off';
    $('srvTxt').textContent = 'offline — start server';
    return false;
  }
}

// ── Tab / video detection ─────────────────────────────────────────────────────
async function detectVideo() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab;

    if (!tab?.url?.includes('youtube.com/watch')) {
      showNoVideo();
      return;
    }

    // Ask content script for richer info
    chrome.tabs.sendMessage(tab.id, { type: 'VC_GET_VIDEO_INFO' }, (info) => {
      if (chrome.runtime.lastError || !info) {
        // Content script not ready yet — fallback to tab info
        info = {
          title:   tab.title?.replace(' - YouTube', '') || 'YouTube Video',
          videoId: new URL(tab.url).searchParams.get('v'),
          url:     tab.url,
        };
      }
      currentVideo = info;
      showVideo(info);
    });
  } catch(e) { showNoVideo(); }
}

function showNoVideo() {
  $('noVid').style.display = '';
  $('vidThumb').style.display = 'none';
  $('vidMeta').style.display = 'none';
  $('goBtn').disabled = true;
}

function showVideo(info) {
  $('noVid').style.display = 'none';
  $('vidThumb').style.display = 'flex';
  $('vidMeta').style.display  = 'block';
  $('vidTitle').textContent = info.title;
  $('vidId').textContent    = `youtube.com/watch?v=${info.videoId}`;

  // Try to show thumbnail
  if (info.videoId) {
    const img = document.createElement('img');
    img.src = `https://img.youtube.com/vi/${info.videoId}/default.jpg`;
    img.onerror = () => { img.remove(); };
    $('vidThumb').innerHTML = '';
    $('vidThumb').appendChild(img);
  }
}

// ── Backend selector ──────────────────────────────────────────────────────────
document.querySelectorAll('.be-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.be-btn').forEach(b => {
      b.className = 'be-btn';
    });
    selectedBe = btn.dataset.be;
    btn.classList.add(BE_ACTIVE[selectedBe]);
    $('beNote').innerHTML = BE_NOTES[selectedBe];
  });
});

// ── Progress helpers ──────────────────────────────────────────────────────────
function showProgress(label, pct, indeterminate = false) {
  $('progWrap').classList.add('show');
  $('progStage').textContent = label;
  const bar = $('progBar');
  if (indeterminate) {
    bar.classList.add('ind');
    $('progPct').textContent = '';
  } else {
    bar.classList.remove('ind');
    bar.style.width = (pct ?? 0) + '%';
    $('progPct').textContent = pct != null ? `${pct}%` : '';
  }
}

function addLog(msg, cls = '') {
  const d = document.createElement('div');
  d.className = 'log-line' + (cls ? ' ' + cls : '');
  d.textContent = '› ' + msg;
  $('logLines').appendChild(d);
}

// ── State restore on popup open ───────────────────────────────────────────────
async function restoreState() {
  const { vc_active_job: job } = await chrome.storage.local.get('vc_active_job');
  if (!job) return false;

  // Make sure this job is for the current video
  if (currentVideo && job.videoId && job.videoId !== currentVideo.videoId) {
    // Different video — clear stale job
    await chrome.storage.local.remove('vc_active_job');
    return false;
  }

  if (job.status === 'done') {
    // Already done — show player
    showPlayer(job.jobId);
    hideSetup();
    return true;
  }

  if (job.status === 'error') {
    showProgress(job.label, 0, false);
    $('progBar').style.background = 'var(--r)';
    addLog(job.message, 'err');
    return true;
  }

  // Still processing
  showProgress(job.label, job.pct, job.pct < 100);
  addLog(job.message || job.label, 'step');
  $('goBtn').disabled = true;

  // Re-attach a lightweight poll to update UI (background worker handles real poll)
  watchJobUntilDone(job.jobId);
  return true;
}

// Lightweight UI-only poll — background.js is the real poller
function watchJobUntilDone(jobId) {
  const iv = setInterval(async () => {
    try {
      const r = await fetch(`${SERVER}/status/${jobId}`);
      const d = await r.json();
      showProgress(
        d.status === 'separating' ? 'Running kuielab_b…' :
        d.status === 'downloading' ? 'Downloading audio…' :
        d.status === 'converting'  ? 'Normalising audio…' :
        d.status === 'done'        ? 'Complete!' :
        d.status === 'error'       ? 'Error' : 'Processing…',
        d.status === 'done' ? 100 : null,
        d.status !== 'done' && d.status !== 'error'
      );
      if (d.status === 'done') {
        clearInterval(iv);
        showPlayer(jobId);
        hideSetup();
      } else if (d.status === 'error') {
        clearInterval(iv);
        addLog(d.message, 'err');
        $('goBtn').disabled = false;
      }
    } catch { clearInterval(iv); }
  }, 1500);
}

function hideSetup() {
  $('setupSection').style.display = 'none';
  $('beNote').style.display = 'none';
}

function showSetup() {
  $('setupSection').style.display = '';
  $('beNote').style.display = '';
}

// ── Main button ───────────────────────────────────────────────────────────────
$('goBtn').addEventListener('click', async () => {
  if (!currentVideo || !currentTab) return;

  $('goBtn').disabled = true;
  $('progWrap').classList.add('show');
  $('player').classList.remove('show');
  $('logLines').innerHTML = '';
  $('progBar').style.background = 'var(--c)';

  addLog('Sending to local server…', 'step');

  try {
    const res = await fetch(`${SERVER}/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url:     currentVideo.url,
        backend: selectedBe,
        videoId: currentVideo.videoId,
      })
    });

    if (!res.ok) {
      const e = await res.json();
      throw new Error(e.error || 'Server error');
    }

    const { job_id } = await res.json();
    addLog(`Job ${job_id} started`, 'step');

    // Tell background worker to poll (survives popup close)
    chrome.runtime.sendMessage({
      type:  'BG_START_JOB',
      jobId: job_id,
      tabId: currentTab.id,
    });

    // Store videoId alongside job so we can match on restore
    await chrome.storage.local.set({
      vc_active_job: {
        jobId:   job_id,
        tabId:   currentTab.id,
        videoId: currentVideo.videoId,
        status:  'queued',
        label:   'Queued…',
        pct:     5,
        message: '',
        filename: null,
      }
    });

    hideSetup();
    watchJobUntilDone(job_id);

  } catch(e) {
    addLog(e.message, 'err');
    showProgress('Failed', 0, false);
    $('progBar').style.background = 'var(--r)';
    $('goBtn').disabled = false;
    showSetup();
  }
});

// ── Player ────────────────────────────────────────────────────────────────────
function showPlayer(jobId) {
  $('progWrap').classList.remove('show');
  $('player').classList.add('show');
  $('goBtn').textContent = 'PROCESS AGAIN';
  $('goBtn').disabled = false;

  // Tell content script to start synced playback
  if (currentTab) {
    chrome.tabs.sendMessage(currentTab.id, {
      type:  'VC_START_PLAYBACK',
      jobId: jobId,
    });
  }

  // Set up download button
  $('plDl').onclick = () => {
    chrome.downloads.download({
      url:      `${SERVER}/download/${jobId}`,
      filename: `vocalcut_${jobId}.wav`,
      saveAs:   true,
    });
  };

  // Start polling content script for playback position
  startPlayerTick();
}

function startPlayerTick() {
  stopPlayerTick();
  playerTick = setInterval(() => {
    if (!currentTab) return;
    chrome.tabs.sendMessage(currentTab.id, { type: 'VC_GET_STATUS' }, (st) => {
      if (chrome.runtime.lastError || !st) return;
      updatePlayerUI(st);
    });
  }, 500);
}

function stopPlayerTick() {
  clearInterval(playerTick);
  playerTick = null;
}

function updatePlayerUI(st) {
  const cur = st.currentTime || 0;
  const dur = st.duration    || 0;
  const pct = dur > 0 ? (cur / dur) * 100 : 0;

  $('tlCur').textContent  = fmtTime(cur);
  $('tlDur').textContent  = fmtTime(dur);
  $('tlFill').style.width = pct + '%';
  $('tlThumb').style.left = pct + '%';
  $('plPlayPause').textContent = st.paused ? '▶' : '⏸';
  $('volSlider').value    = st.volume ?? 1;
}

function fmtTime(s) {
  s = Math.floor(s || 0);
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, '0');
  return `${m}:${sec}`;
}

// Timeline click to seek
$('tlTrack').addEventListener('click', (e) => {
  if (!currentTab) return;
  const rect = $('tlTrack').getBoundingClientRect();
  const frac = (e.clientX - rect.left) / rect.width;

  chrome.tabs.sendMessage(currentTab.id, { type: 'VC_GET_STATUS' }, (st) => {
    if (!st) return;
    const seekTo = frac * (st.duration || 0);
    chrome.tabs.sendMessage(currentTab.id, { type: 'VC_SEEK', time: seekTo });
  });
});

// Play/pause button
$('plPlayPause').addEventListener('click', () => {
  if (!currentTab) return;
  // Just click the YT play button — content script mirrors it
  chrome.tabs.sendMessage(currentTab.id, { type: 'VC_GET_STATUS' }, (st) => {
    if (!st) return;
    chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      func: (paused) => {
        const vid = document.querySelector('video');
        if (!vid) return;
        paused ? vid.play() : vid.pause();
      },
      args: [st.paused],
    });
  });
});

// Volume slider
$('volSlider').addEventListener('input', (e) => {
  if (!currentTab) return;
  chrome.tabs.sendMessage(currentTab.id, {
    type:   'VC_SET_VOLUME',
    volume: parseFloat(e.target.value),
  });
});

// Stop button — restore original audio
$('plStop').addEventListener('click', async () => {
  if (currentTab) {
    chrome.tabs.sendMessage(currentTab.id, { type: 'VC_STOP_PLAYBACK' });
  }
  stopPlayerTick();
  $('player').classList.remove('show');
  $('progWrap').classList.remove('show');
  $('logLines').innerHTML = '';
  $('goBtn').textContent = 'REMOVE BACKGROUND MUSIC';
  $('goBtn').disabled = !currentVideo;
  showSetup();

  // Clear stored job
  chrome.runtime.sendMessage({ type: 'BG_CLEAR_JOB' });
  await chrome.storage.local.remove('vc_active_job');
});

// ── Init ──────────────────────────────────────────────────────────────────────
(async () => {
  await checkServer();
  await detectVideo();

  if (currentVideo) {
    $('goBtn').disabled = false;
    const restored = await restoreState();
    if (!restored) {
      // Check if content script already has active playback
      if (currentTab) {
        chrome.tabs.sendMessage(currentTab.id, { type: 'VC_GET_STATUS' }, (st) => {
          if (chrome.runtime.lastError || !st || !st.active) return;
          // Playback already running from a previous popup open
          showPlayer(st.jobId);
          hideSetup();
        });
      }
    }
  }
})();
