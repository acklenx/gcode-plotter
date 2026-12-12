#!/bin/sh
# Rebuild the web app + simulator and (re)start it:  tools/sim.sh [port] [speed]
cd "$(dirname "$0")/.." || exit 1
PORT=${1:-8176}
python3 tools/build_web.py || exit 1
g++ -std=c++17 -O2 -Wno-format-truncation -Ilib/plotcore -pthread sim/main.cpp lib/plotcore/*.cpp -o sim/plotsim.new || exit 1
[ -f sim/.pid ] && kill "$(cat sim/.pid)" 2>/dev/null
for p in $(pgrep -x plotsim); do kill "$p" 2>/dev/null; done
sleep 0.3
mv sim/plotsim.new sim/plotsim
SIM_SPEED=${2:-20} nohup sim/plotsim "$PORT" > sim/.log 2>&1 &
echo $! > sim/.pid
sleep 0.5
echo "simulator: http://localhost:$PORT"
