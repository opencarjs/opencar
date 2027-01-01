add("Turbo Straight-six", "3.0 L big single turbo, blow-off valve", [](EngineSpec& s) {
    s.cyl = layout(even(6), {0}, {0.45, 0.42, 0.50, 0.44, 0.52, 0.47});
    s.reductionStart = true; s.coldTurns = 2; s.startFast = 0; s.startFlare = 0.40; s.startLoud = 3.2;
    s.litres = 3.0; s.boreStroke = 1.0; s.compression = 8.8; s.idle = 820; s.redline = 7800; s.inertia = 0.2;
    s.headerDia = 0.044;
    s.exhaust = {{0.18, 0.055, 3500, 0.82}, {1.8, 0.089, 7000, 0.97}, {0.45, 0.170, 3000, 0.94}, {0.55, 0.089, 8000, 0.97}};
    s.steep = 1.0; s.crackle = 0.7; s.exNoise = 1.2;
    s.blown = Blown::Turbo; s.boostBar = 1.4; s.spool = 1.35; s.bov = Valve::BlowOff; s.whistle = 1.2;
    s.inLevel = 0.40; s.mass = 1550; s.vmax = 300; s.gears = 6;
    s.grip = 0.85;
});
