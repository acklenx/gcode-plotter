#!/bin/sh
# Rebuild the web app + simulator and (re)start it:  tools/sim.sh [port] [speed]
cd "$(dirname "$0")/.." || exit 1
PORT=${1:-8176}
python3 tools/build_web.py || exit 1
# the same steps/mm the firmware is built with (platformio.ini); the other DEFAULT_ values stay at
# hal.h's because the browser tests are written for a home at the bottom left
FWDEFAULTS=$(grep -oE -- "-DDEFAULT_STEPS_PER_MM=[0-9.f]+" platformio.ini)
g++ -std=c++17 -O2 -Wno-format-truncation -Ilib/plotcore -pthread $FWDEFAULTS sim/main.cpp lib/plotcore/*.cpp -o sim/plotsim.new || exit 1
[ -f sim/.pid ] && kill "$(cat sim/.pid)" 2>/dev/null
for p in $(pgrep -x plotsim); do kill "$p" 2>/dev/null; done
sleep 0.3
mv sim/plotsim.new sim/plotsim
# its flash file system starts as a freshly flashed plotter's: the web app from data/
rm -rf sim/fs && mkdir -p sim/fs && cp -r data/www sim/fs/
SIM_SPEED=${2:-20} nohup sim/plotsim "$PORT" > sim/.log 2>&1 &
echo $! > sim/.pid
sleep 0.5
echo "simulator: http://localhost:$PORT"
