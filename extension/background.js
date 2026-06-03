/**
 * VocalCut background.js
 * Handles job polling so progress survives popup close.
 * Stores state in chrome.storage.local.
 */

const SERVER = 'http://localhost:8765';

// Poll a job until done/error, storing state throughout
async function pollJob(jobId, tabId) {
  const STATUS_MAP = {
    queued:      { label: 'Queued…',               pct: 5  },
    downloading: { label: 'Downloading audio…',    pct: 20 },
    converting:  { label: 'Normalising audio…',    pct: 35 },
    separating:  { label: 'Running kuielab_b…',    pct: 55 },
    done:        { label: 'Complete!',             pct: 100 },
    error:       { label: 'Error',                 pct: 0  },
  };

  let lastStatus = '';

  return new Promise((resolve, reject) => {
    const iv = setInterval(async () => {
      try {
        const r = await fetch(`${SERVER}/status/${jobId}`);
        const d = await r.json();

        if (d.status !== lastStatus) {
          lastStatus = d.status;
          const mapped = STATUS_MAP[d.status] || { label: d.status, pct: 50 };

          // Persist to storage so popup can read it on open
          await chrome.storage.local.set({
            vc_active_job: {
              jobId,
              tabId,
              status:   d.status,
              label:    mapped.label,
              pct:      mapped.pct,
              message:  d.message || '',
              filename: d.filename || null,
            }
          });
        }

        if (d.status === 'done') {
          clearInterval(iv);
          resolve(d);
        } else if (d.status === 'error') {
          clearInterval(iv);
          reject(new Error(d.message || 'Processing failed'));
        }
      } catch (e) {
        clearInterval(iv);
        reject(new Error('Lost connection to server'));
      }
    }, 1500);
  });
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  if (msg.type === 'BG_START_JOB') {
    const { jobId, tabId } = msg;

    pollJob(jobId, tabId)
      .then(() => {
        // Signal the content script to start playback
        chrome.tabs.sendMessage(tabId, {
          type: 'VC_START_PLAYBACK',
          jobId,
        });
      })
      .catch(async (e) => {
        await chrome.storage.local.set({
          vc_active_job: {
            jobId, tabId,
            status: 'error',
            label: 'Error',
            pct: 0,
            message: e.message,
            filename: null,
          }
        });
      });

    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'BG_CLEAR_JOB') {
    chrome.storage.local.remove('vc_active_job');
    sendResponse({ ok: true });
    return true;
  }
});

chrome.runtime.onInstalled.addListener(() => {
  console.log('VocalCut v3 installed');
});
