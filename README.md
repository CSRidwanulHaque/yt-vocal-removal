# VocalCut 🎤

> Remove background music from any YouTube video — synced, local, private.

A Chrome extension + local Python server that strips background music from YouTube videos in real-time using the **kuielab_b_vocals** AI model. Clean audio plays in sync with the video directly in your browser. Nothing leaves your machine.

![VocalCut UI](docs/screenshot.png)

---

## Features

- 🎵 **BGM removal** via kuielab_b_vocals.onnx (KUIELab MDX-Net)
- 🔄 **Synced playback** — clean audio plays in lock-step with the YouTube video
- ⏯ **Full controls** — play/pause/seek/volume from the extension popup
- 💾 **Progress persists** — close the popup and it picks up where it left off
- 🖥 **Multi-backend** — NVIDIA CUDA, AMD DirectML, or CPU
- 🔒 **100% local** — no API keys, no uploads, no cloud

---

## How it works

```
YouTube URL
    │
    ▼  yt-dlp
Audio (best quality WAV)
    │
    ▼  ffmpeg
Normalised 44100 Hz stereo WAV
    │
    ▼  kuielab_b_vocals.onnx
    │  ONNX Runtime (CUDA / DirectML / CPU)
    │
    ├── vocals.wav  ◄── streamed to browser, synced with YT video
    └── instrumental (discarded)
```

---

## Requirements

- Python 3.10+
- Google Chrome
- ffmpeg
- A YouTube video

---

## Setup

### 1. Clone

```bash
git clone https://github.com/YOUR_USERNAME/vocalcut.git
cd vocalcut
```

### 2. Create a virtual environment (recommended)

```bash
python -m venv venv

# Windows
venv\Scripts\activate

# macOS / Linux
source venv/bin/activate
```

### 3. Run setup (auto-detects your GPU)

```bash
python setup.py
```

This installs all dependencies and downloads the `kuielab_b_vocals.onnx` model (~63 MB).

| Hardware | Installed | Provider |
|---|---|---|
| NVIDIA GPU | `onnxruntime-gpu` | `CUDAExecutionProvider` |
| AMD GPU (Windows) | `onnxruntime-directml` | `DmlExecutionProvider` |
| AMD GPU (Linux) | `onnxruntime-rocm` | `ROCMExecutionProvider` |
| No GPU | `onnxruntime` | `CPUExecutionProvider` |

Install **ffmpeg** if not already present:

```bash
# Windows
winget install ffmpeg

# macOS
brew install ffmpeg

# Ubuntu / Debian
sudo apt install ffmpeg
```

### 4. Start the server

```bash
python server/server.py
```

Or use the convenience script:

```bash
# Windows
start.bat

# macOS / Linux
./start.sh
```

### 5. Load the Chrome extension

1. Open `chrome://extensions/`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**
4. Select the `extension/` folder

Pin VocalCut to your toolbar via the puzzle piece icon.

---

## Usage

1. Go to any YouTube video
2. Click the **VocalCut** icon
3. Select your compute backend (NVIDIA / AMD / CPU)
4. Click **REMOVE BACKGROUND MUSIC**
5. Wait 30s – 4 min depending on your hardware
6. Clean audio plays automatically, synced to the video
7. Optionally download the clean `.wav`

---

## Expected processing times

| Backend | Hardware example | Time (3-min song) |
|---|---|---|
| CUDA | RTX 3060 | ~10–15s |
| DirectML | Radeon 780M / 890M iGPU | ~40–90s |
| DirectML | RX 7900 XTX | ~8–15s |
| CPU | Ryzen 7 / Core i7 | ~2–4 min |

---

## Project structure

```
vocalcut/
├── setup.py               ← one-time setup, auto GPU detection
├── start.bat              ← Windows quick-start
├── start.sh               ← macOS/Linux quick-start
├── server/
│   └── server.py          ← Flask server + kuielab pipeline
└── extension/
    ├── manifest.json
    ├── popup.html          ← extension UI + mini player
    ├── popup.js            ← state management, player controls
    ├── content.js          ← YT sync engine, audio injection
    └── background.js       ← persistent job polling
```

---

## Model

**kuielab_b_vocals.onnx** — KUIELab MDX-Net B, retrained by the UVR team.

- Architecture: TFC-TDF U-Net (time-frequency + time-domain dual stream)
- Vocals SDR: ~8.97 dB on MUSDB18-HQ
- Size: ~63 MB
- Format: ONNX (runs on any runtime)
- Speed: 2–3× faster than Demucs htdemucs

The model is **not included** in this repo (binary, ~63 MB). It's downloaded automatically by `setup.py`.

---

## Troubleshooting

**Extension popup shows "offline"**
Make sure `python server/server.py` is running. Check the terminal for errors.

**DirectML not working on AMD**
Run `python -c "import onnxruntime as ort; print(ort.get_available_providers())"` — you should see `DmlExecutionProvider`. Requires Windows 10 1903+ and DirectX 12.

**yt-dlp errors**
Update yt-dlp: `pip install -U yt-dlp`

**ffmpeg not found**
If ffmpeg is installed but not in PATH, the server uses `static-ffmpeg` as a fallback (installed by setup.py).

**Access denied installing packages**
Run PowerShell as Administrator, or use a virtual environment.

---

## Contributing

PRs welcome. Open an issue first for big changes.

---

## License

MIT — see [LICENSE](LICENSE)

Model weights (kuielab_b_vocals.onnx) are distributed by the UVR / audio-separator project under their respective licenses.
