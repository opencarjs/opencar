add("Boxer Four Turbo", "2.5 L, unequal headers, that off-beat rumble", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startFlare = 0.5; s.startOpen = 1;
    s.caseLevel = 0.04; s.starterDecay = 20; s.startLoud = 1.0;
    // One side's pulses travel almost a metre further before they reach the collector.
    s.cyl = layout(even(4), {0}, {0.50, 0.58, 1.35, 1.48});
    s.litres = 2.5; s.boreStroke = 1.26; s.compression = 8.4; s.idle = 780; s.redline = 6900; s.inertia = 0.165;
    s.burnVar = 0.06; s.headerDia = 0.044;
    s.exhaust = {{0.22, 0.055, 3500, 0.88}, {1.9, 0.076, 6500, 0.97}, {0.45, 0.165, 2600, 0.94}, {0.45, 0.076, 7000, 0.97}};
    s.steep = 0.9; s.crackle = 0.6;
    s.blown = Blown::Turbo; s.boostBar = 1.0; s.spool = 0.9; s.bov = Valve::BlowOff;
    s.inLevel = 0.32; s.mass = 1450; s.vmax = 250; s.gears = 6;
    s.grip = 1.05;                             // all-wheel drive
});
