; 50 mm square with a 40 mm circle inside. Measure the square to set steps_per_mm.
G28
G0 X5 Y5
M3
G1 X55 Y5 F400
G1 X55 Y55
G1 X5 Y55
G1 X5 Y5
M5
G0 X50 Y30
M3
G2 X50 Y30 I-20 J0 F400
M5
G0 X0 Y0
M18
