#!/usr/bin/env python3
"""
VocalCut Setup Script
─────────────────────
Auto-detects your GPU and installs the correct onnxruntime variant.
Run once before starting the server.

  python setup.py
"""

import subprocess, sys, platform, shutil

def run(cmd, **kw):
    print(f"  $ {' '.join(cmd)}")
    result = subprocess.run(cmd, **kw)
    return result

def pip(*pkgs):
    run([sys.executable, "-m", "pip", "install", "--upgrade", *pkgs])

def detect_gpu():
    """Returns: 'nvidia' | 'amd_windows' | 'amd_linux' | 'cpu'"""
    system = platform.system()

    # Check for NVIDIA
    if shutil.which("nvidia-smi"):
        try:
            r = subprocess.run(["nvidia-smi"], capture_output=True, text=True, timeout=5)
            if r.returncode == 0:
                return "nvidia"
        except Exception:
            pass

    # Check for AMD on Windows (DirectML path)
    if system == "Windows":
        try:
            r = subprocess.run(
                ["powershell", "-Command",
                 "Get-WmiObject Win32_VideoController | Select-Object Name | Format-List"],
                capture_output=True, text=True, timeout=10
            )
            if "AMD" in r.stdout or "Radeon" in r.stdout or "RDNA" in r.stdout:
                return "amd_windows"
        except Exception:
            pass

    # Check for AMD on Linux (ROCm path)
    if system == "Linux":
        try:
            r = subprocess.run(["rocm-smi"], capture_output=True, text=True, timeout=5)
            if r.returncode == 0:
                return "amd_linux"
        except FileNotFoundError:
            pass
        # Check via lspci
        if shutil.which("lspci"):
            r = subprocess.run(["lspci"], capture_output=True, text=True)
            if "AMD" in r.stdout and ("VGA" in r.stdout or "Display" in r.stdout):
                return "amd_linux"

    return "cpu"

def main():
    print("\n╔═══════════════════════════════╗")
    print("║   VocalCut Setup v2.0         ║")
    print("╚═══════════════════════════════╝\n")

    print("[1/4] Detecting GPU…")
    gpu = detect_gpu()
    print(f"      Detected: {gpu.upper()}\n")

    print("[2/4] Installing base dependencies…")
    pip("flask", "flask-cors", "yt-dlp")

    print("\n[3/4] Installing onnxruntime for your platform…")

    if gpu == "nvidia":
        print("      → NVIDIA detected: installing onnxruntime-gpu (CUDA)")
        # Remove any existing ort first to avoid conflicts
        run([sys.executable, "-m", "pip", "uninstall", "-y",
             "onnxruntime", "onnxruntime-directml", "onnxruntime-rocm"],
            capture_output=True)
        pip("onnxruntime-gpu")

    elif gpu == "amd_windows":
        print("      → AMD on Windows detected: installing onnxruntime-directml")
        run([sys.executable, "-m", "pip", "uninstall", "-y",
             "onnxruntime", "onnxruntime-gpu", "onnxruntime-rocm"],
            capture_output=True)
        pip("onnxruntime-directml")

    elif gpu == "amd_linux":
        print("      → AMD on Linux detected: installing onnxruntime-rocm")
        run([sys.executable, "-m", "pip", "uninstall", "-y",
             "onnxruntime", "onnxruntime-gpu", "onnxruntime-directml"],
            capture_output=True)
        # ROCm ort is on a special index
        run([sys.executable, "-m", "pip", "install",
             "--index-url", "https://download.pytorch.org/whl/rocm6.1",
             "onnxruntime-rocm"])

    else:
        print("      → No GPU detected: installing onnxruntime (CPU)")
        run([sys.executable, "-m", "pip", "uninstall", "-y",
             "onnxruntime-gpu", "onnxruntime-directml", "onnxruntime-rocm"],
            capture_output=True)
        pip("onnxruntime")

    print("\n[4/4] Installing audio-separator and downloading kuielab_b model…")
    pip("audio-separator[cpu]")  # base install (ort already handled above)

    print("\n      Downloading kuielab_b_vocals.onnx (~63 MB)…")
    r = run([sys.executable, "-m", "audio_separator",
             "--download-model", "kuielab_b_vocals.onnx"],
            capture_output=False)
    if r.returncode != 0:
        # Try alternative CLI name
        r2 = run(["audio-separator", "--download-model", "kuielab_b_vocals.onnx"])

    # Verify providers
    print("\n──────────────────────────────────────")
    print("Verifying ONNX Runtime providers…")
    try:
        import onnxruntime as ort
        providers = ort.get_available_providers()
        print(f"Available providers: {providers}")

        if gpu == "nvidia" and "CUDAExecutionProvider" not in providers:
            print("\n⚠  CUDAExecutionProvider not found.")
            print("   Make sure CUDA toolkit is installed: https://developer.nvidia.com/cuda-downloads")
        elif gpu == "amd_windows" and "DmlExecutionProvider" not in providers:
            print("\n⚠  DmlExecutionProvider not found.")
            print("   Requires Windows 10/11 with DirectX 12 support.")
        elif gpu == "amd_linux" and "ROCMExecutionProvider" not in providers:
            print("\n⚠  ROCMExecutionProvider not found.")
            print("   Check ROCm installation: https://rocm.docs.amd.com/en/latest/")
    except ImportError:
        print("⚠  onnxruntime not importable — check install above for errors")

    print("""
╔═══════════════════════════════════════════╗
║   Setup complete!                         ║
║                                           ║
║   Also install ffmpeg if not present:     ║
║   Windows : winget install ffmpeg         ║
║   macOS   : brew install ffmpeg           ║
║   Ubuntu  : sudo apt install ffmpeg       ║
║                                           ║
║   Then start the server:                  ║
║   python server/server.py                 ║
╚═══════════════════════════════════════════╝
""")

if __name__ == "__main__":
    main()
