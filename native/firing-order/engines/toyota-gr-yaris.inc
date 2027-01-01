add("Toyota GR Yaris", "1.6 L turbo three-cylinder, all-wheel drive", [](EngineSpec& s) {
    s.reductionStart = true; s.startFlare = 0.5; s.startOpen = 1;
    s.caseLevel = 0.10; s.starterDecay = 20; s.startLoud = 0.9;
    // Fires 1-2-3, every 240 degrees, into a short manifold that is one piece with the turbo.
    s.cyl = layout(even(3), {0}, {0.13, 0.10, 0.13});
    s.litres = 1.618; s.boreStroke = 87.5 / 89.7; s.compression = 10.5; s.idle = 850; s.redline = 7200; s.inertia = 0.14;
    s.breath = 0.9; s.evo = 131; s.evc = 385; s.ivo = 330; s.ivc = 589; s.friction = 0.8; s.headerDia = 0.039;
    s.exhaust = {{0.094, 0.050, 3200, 0.85}, {0.70, 0.052, 7000, 0.97}, {0.61, 0.170, 2800, 0.94}, {0.375, 0.056, 7000, 0.97}};
    s.steep = 1.25; s.crackle = 0.3;
    s.blown = Blown::Turbo; s.boostBar = 1.3; s.spool = 0.7; s.bov = Valve::BlowOff; s.whistle = 1.0;
    s.runnerLen = 0.40; s.ductLen = 0.53; s.inLevel = 0.30; s.mechLevel = 0.18;
    s.mass = 1280; s.vmax = 285; s.gears = 6; s.spread = 4.6; s.shiftTime = 0.20;
    s.grip = 0.95; s.pedalTime = 0.13;           // all-wheel drive
});
