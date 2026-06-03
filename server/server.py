#!/usr/bin/env python3
"""
VocalCut Local Server v2
─────────────────────────
Model  : kuielab_b_vocals.onnx  (KUIELab MDX-Net B, retrained by UVR team)
Backends: NVIDIA CUDA  → onnxruntime-gpu  (CUDAExecutionProvider)
          AMD DirectML → onnxruntime-directml (DmlExecutionProvider)   [Windows]
          AMD ROCm     → onnxruntime-rocm     (ROCMExecutionProvider)  [Linux]
          CPU          → onnxruntime           (CPUExecutionProvider)

Listens on http://localhost:8765
"""
import static_ffmpeg
static_ffmpeg.add_paths()  # injects ffmpeg into PATH for this process
import os, sys, uuid, shutil, subprocess, threading, json
from pathlib import Path
from flask import Flask, request, jsonify, send_file
from flask_cors import CORS

app  = Flask(__name__)
CORS(app, origins=["chrome-extension://*"])

WORK_DIR   = Path("./vocalcut_jobs")
MODEL_NAME = "kuielab_b_vocals.onnx"
WORK_DIR.mkdir(exist_ok=True)

# ── Detect / configure ONNX Runtime backend ──────────────────────────────────

def detect_available_providers():
    """Return list of providers onnxruntime can actually use on this machine."""
    try:
        import onnxruntime as ort
        return ort.get_available_providers()
    except ImportError:
        return []

def build_separator(backend: str):
    """
    Create an audio_separator.Separator configured for the requested backend.
    Falls back gracefully: cuda → cpu, directml → cpu, rocm → cpu.
    """
    from audio_separator.separator import Separator

    providers = detect_available_providers()
    chosen_provider = "CPUExecutionProvider"

    if backend == "cuda":
        if "CUDAExecutionProvider" in providers:
            chosen_provider = "CUDAExecutionProvider"
        else:
            print("[warn] CUDA not available, falling back to CPU")

    elif backend == "directml":
        if "DmlExecutionProvider" in providers:
            chosen_provider = "DmlExecutionProvider"
        else:
            print("[warn] DirectML not available, falling back to CPU")

    elif backend == "rocm":
        if "ROCMExecutionProvider" in providers:
            chosen_provider = "ROCMExecutionProvider"
        else:
            print("[warn] ROCm not available, falling back to CPU")

    print(f"[backend] Using ONNX provider: {chosen_provider}")

    sep = Separator(
        log_level=20,
        mdx_params={
            "hop_length":    1024,
            "segment_size":  256,
            "overlap":       0.25,
            "batch_size":    1,
            "enable_denoise": False,
        },
        vr_params={},
        demucs_params={},
    )

    # Inject the execution provider before model load
    # audio-separator exposes this via ort_providers on newer versions (0.18+)
    if hasattr(sep, 'ort_providers'):
        sep.ort_providers = [chosen_provider]
    elif hasattr(sep, 'execution_provider'):
        sep.execution_provider = chosen_provider

    return sep, chosen_provider

# Track active backend for /health
ACTIVE_BACKEND = "cpu"

# ── Job store ─────────────────────────────────────────────────────────────────
jobs = {}

def upd(jid, status, msg="", filename=None, output_path=None):
    jobs[jid].update({"status": status, "message": msg})
    if filename:    jobs[jid]["filename"]    = filename
    if output_path: jobs[jid]["output_path"] = output_path

# ── Routes ────────────────────────────────────────────────────────────────────

@app.route("/health")
def health():
    providers = detect_available_providers()
    return jsonify({
        "status":    "ok",
        "model":     MODEL_NAME,
        "backend":   ACTIVE_BACKEND,
        "providers": providers,
    })

@app.route("/process", methods=["POST"])
def process():
    data    = request.json or {}
    url     = data.get("url", "")
    backend = data.get("backend", "cpu")   # cuda | directml | rocm | cpu

    if "youtube.com/watch" not in url:
        return jsonify({"error": "Invalid YouTube URL"}), 400
    if backend not in ("cuda", "directml", "rocm", "cpu"):
        return jsonify({"error": "Invalid backend"}), 400

    jid = str(uuid.uuid4())[:8]
    jobs[jid] = {"status": "queued", "message": "Queued", "filename": None, "output_path": None}
    threading.Thread(target=run_pipeline, args=(jid, url, backend), daemon=True).start()
    return jsonify({"job_id": jid})

@app.route("/status/<jid>")
def status(jid):
    if jid not in jobs:
        return jsonify({"error": "Not found"}), 404
    return jsonify(jobs[jid])

@app.route("/download/<jid>")
def download(jid):
    if jid not in jobs:
        return jsonify({"error": "Not found"}), 404
    j = jobs[jid]
    if j["status"] != "done" or not j.get("output_path"):
        return jsonify({"error": "Not ready"}), 404
    return send_file(j["output_path"], as_attachment=True,
                     download_name=j["filename"], mimetype="audio/wav")

@app.route("/providers")
def providers():
    """Helper endpoint: tells the extension which ONNX providers are available."""
    return jsonify({"providers": detect_available_providers()})

# ── Pipeline ──────────────────────────────────────────────────────────────────

def run_pipeline(jid, url, backend):
    global ACTIVE_BACKEND
    job_dir = WORK_DIR / jid
    job_dir.mkdir(parents=True, exist_ok=True)

    try:
        # ── 1. Download audio ──────────────────────────────────────────────
        upd(jid, "downloading", "Downloading audio via yt-dlp…")

        dl = subprocess.run([
            "yt-dlp",
            "--extract-audio",
            "--audio-format", "wav",
            "--audio-quality", "0",
            "--output", str(job_dir / "input.%(ext)s"),
            "--no-playlist",
            url,
        ], capture_output=True, text=True, timeout=120)

        if dl.returncode != 0:
            raise RuntimeError(f"yt-dlp: {dl.stderr[-300:]}")

        wav_files = list(job_dir.glob("input.*"))
        if not wav_files:
            raise RuntimeError("Download produced no file")
        input_file = wav_files[0]

        # ── 2. Normalise to WAV 44100 stereo ──────────────────────────────
        upd(jid, "converting", "Normalising audio…")
        wav_input = job_dir / "input_norm.wav"

        ff = subprocess.run([
            "ffmpeg", "-y", "-i", str(input_file),
            "-ar", "44100", "-ac", "2", "-sample_fmt", "s16",
            str(wav_input)
        ], capture_output=True, text=True, timeout=60)

        if ff.returncode != 0:
            raise RuntimeError(f"ffmpeg: {ff.stderr[-200:]}")

        # ── 3. Run kuielab_b via audio-separator ──────────────────────────
        upd(jid, "separating", f"kuielab_b_vocals ({backend.upper()})…")

        sep, provider = build_separator(backend)
        ACTIVE_BACKEND = provider.replace("ExecutionProvider", "").lower()

        sep.load_model(MODEL_NAME)

        # audio-separator outputs files into its configured output_dir
        # We need to point it at our job_dir
        sep.output_dir = str(job_dir)

        out_files = sep.separate(str(wav_input))
        # out_files is a list of absolute paths

        # Find the vocals stem — audio-separator names it like:
        # input_norm_(Vocals)_kuielab_b_vocals.wav
        vocal_path = None
        for f in out_files:
            fname = Path(f).name.lower()
            if "vocal" in fname and "instrument" not in fname:
                vocal_path = f
                break

        if not vocal_path:
            # fallback: take first file
            if out_files:
                vocal_path = out_files[0]
            else:
                raise RuntimeError(
                    "No output files produced. "
                    "Is kuielab_b_vocals.onnx downloaded? Run: "
                    "audio-separator --download-model kuielab_b_vocals.onnx"
                )

        final = job_dir / f"vocalcut_{jid}_vocals.wav"
        shutil.copy(vocal_path, final)

        upd(jid, "done",
            f"✓ Done · provider: {provider}",
            filename=final.name,
            output_path=str(final))

    except subprocess.TimeoutExpired:
        upd(jid, "error", "Timed out — video may be too long")
    except RuntimeError as e:
        upd(jid, "error", str(e))
    except Exception as e:
        upd(jid, "error", f"Unexpected: {e}")

# ── Main ──────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    print("""
╔═══════════════════════════════════════════════╗
║   VocalCut Server v2.0                        ║
║   Model  : kuielab_b_vocals.onnx              ║
║   Backends: CUDA · DirectML · ROCm · CPU      ║
║   URL    : http://localhost:8765              ║
╚═══════════════════════════════════════════════╝
""")

    # Quick provider report on startup
    try:
        import onnxruntime as ort
        p = ort.get_available_providers()
        print(f"[ort] Available providers: {p}\n")
    except ImportError:
        print("[warn] onnxruntime not installed yet — run setup first\n")

    app.run(host="127.0.0.1", port=8765, debug=False)
