# Build helpers.  `make` = tests + firmware.
PIO = $(HOME)/.venvs/platformio/bin/pio
CORE = lib/plotcore
CXXFLAGS = -std=c++17 -O2 -Wall -Wextra -Wno-format-truncation -Wno-unused -I$(CORE) -pthread
URL = http://localhost:8176
# the first-boot defaults the firmware is built with, taken from platformio.ini
FWDEFAULTS = $(shell grep -oE -- "-DDEFAULT_[A-Z_]+=[-0-9.f]+" platformio.ini)

all: test firmware

web:            ## bundle web-src/ into ../site (and site/www) and data/www (the flash storage image)
	python3 tools/build_web.py

demos:          ## regenerate the demo drawings
	python3 tools/make_demos.py

sim: web        ## build and (re)start the PC simulator on port 8176
	tools/sim.sh 8176 40

test: web       ## PC tests of the firmware core
	g++ $(CXXFLAGS) test_native/test_core.cpp $(CORE)/*.cpp -o /tmp/plot_test_core && /tmp/plot_test_core
	g++ $(CXXFLAGS) $(FWDEFAULTS) test_native/test_defaults.cpp $(CORE)/*.cpp -o /tmp/plot_test_defaults && /tmp/plot_test_defaults

webtest: sim    ## browser tests, accessibility scan and Lighthouse against the simulator
	node test_web/gexplain.test.mjs
	node test_web/fonts.test.mjs
	node test_web/app.test.mjs $(URL) /tmp
	node test_web/serial.test.mjs $(URL)
	node test_web/ble.test.mjs $(URL)
	node test_web/appupdate.test.mjs $(URL)
	node test_web/autoupdate.test.mjs
	node test_web/logs.test.mjs $(URL)
	node test_web/cloud.test.mjs $(URL)
	node test_web/a11y.mjs $(URL)
	tools/lighthouse.sh $(URL)/

firmware: web   ## build the firmware + the app's files (flash storage) into one ../penplotter-pico2w.uf2
	$(PIO) run
	$(PIO) run -t buildfs
	python3 tools/make_uf2.py .pio/build/pico2w/firmware.uf2 .pio/build/pico2w/littlefs.bin .pio/build/pico2w/firmware.elf ../penplotter-pico2w.uf2
	python3 tools/publish_fw.py .pio/build/pico2w/firmware.bin

.PHONY: all web demos sim test webtest firmware
