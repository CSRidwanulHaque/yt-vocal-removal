#!/bin/bash
echo ""
echo " VocalCut - Starting server..."
echo ""

# Activate venv if it exists
if [ -f "venv/bin/activate" ]; then
    source venv/bin/activate
fi

python server/server.py
