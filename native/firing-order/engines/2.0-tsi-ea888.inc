add("2.0 TSI EA888", "2.0 L turbo hot hatch, quick spool, dual-clutch", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startFlare = 0.4; s.startOpen = 1;
    s.caseLevel = 0.15; s.starterDecay = 20; s.startLoud = 0.65;
    // Fires 1-3-4-2. The manifold is cast into the head: 1+4 and 2+3 each share a port to the turbo.
    s.cyl = {{0, 0, 0.16, 0}, {180, 0, 0.12, 1}, {360, 0, 0.16, 0}, {540, 0, 0.12, 1}};
    s.litres = 2.0; s.boreStroke = 0.89; s.compression = 9.6; s.idle = 800; s.redline = 6800; s.inertia = 0.14;
    s.breath = 0.80; s.headerDia = 0.040;
    s.exhaust = {{0.15, 0.050, 3200, 0.85}, {1.9, 0.070, 6500, 0.97}, {0.45, 0.160, 2700, 0.94}, {0.50, 0.066, 7000, 0.97}};
    s.steep = 0.95; s.crackle = 0.5;
    s.blown = Blown::Turbo; s.boostBar = 0.9; s.spool = 0.65; s.bov = Valve::BlowOff; s.whistle = 1.1;
    s.inLevel = 0.40; s.mechLevel = 0.22;
    s.mass = 1450; s.vmax = 285; s.gears = 6; s.spread = 5.0; s.shiftTime = 0.08;    // tall top gear: tops out near 250 km/h
    s.grip = 0.65;                             // front-wheel drive
});
