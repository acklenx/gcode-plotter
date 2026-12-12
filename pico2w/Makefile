# Build helpers.  `make` = tests + firmware.
PIO = $(HOME)/.venvs/platformio/bin/pio
CORE = lib/plotcore
CXXFLAGS = -std=c++17 -O2 -Wall -Wextra -Wno-format-truncation -Wno-unused -I$(CORE) -pthread
URL = http://localhost:8176

all: test firmware

web:            ## bundle web-src/ into ../site and lib/plotcore/assets.cpp
	python3 tools/build_web.py

demos:          ## regenerate the demo drawings
	python3 tools/make_demos.py

sim: web        ## build and (re)start the PC simulator on port 8176
	tools/sim.sh 8176 40

test: web       ## PC tests of the firmware core
	g++ $(CXXFLAGS) test_native/test_core.cpp $(CORE)/*.cpp -o /tmp/plot_test_core && /tmp/plot_test_core

webtest: sim    ## browser tests, accessibility scan and Lighthouse against the simulator
	node test_web/gexplain.test.mjs
	node test_web/fonts.test.mjs
	node test_web/app.test.mjs $(URL) /tmp
	node test_web/serial.test.mjs $(URL)
	node test_web/a11y.mjs $(URL)
	tools/lighthouse.sh $(URL)/

firmware: web   ## build the Pico firmware and copy it to ../penplotter-pico2w.uf2
	$(PIO) run
	cp .pio/build/pico2w/firmware.uf2 ../penplotter-pico2w.uf2

.PHONY: all web demos sim test webtest firmware
