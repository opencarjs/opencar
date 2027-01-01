add("BMW 3.0d Straight-6", "3.0 L M57 / N57 common-rail turbodiesel", [](EngineSpec& s) {
    s.coldTurns = 1.5; s.startFast = 40; s.startFlare = 0.08; s.startOpen = 1; s.startLoud = 1.1;
    s.starterGear = 0.65; s.starterDull = 3000; s.fadeCrank = true;
    s.diesel = true; s.commonRail = true;
    // 1-5-3-6-2-4 into a short cast manifold.
    s.cyl = layout(even(6), {0}, {0.28, 0.24, 0.20, 0.29, 0.23, 0.19});
    s.litres = 2.993; s.boreStroke = 0.933; s.compression = 16.5; s.idle = 700; s.redline = 5000; s.inertia = 0.29;
    s.breath = 0.55; s.friction = 1.1; s.evc = 372; s.ivo = 348; s.ivc = 580; s.burnVar = 0.018;
    s.headerDia = 0.038;
    s.exhaust = {{0.18, 0.055, 2400, 0.82}, {1.70, 0.070, 4800, 0.97}, {0.45, 0.135, 1800, 0.86}, {0.55, 0.068, 6000, 0.97}};
    s.steep = 0.45; s.plenum = 4.5;
    s.blown = Blown::Turbo; s.boostBar = 1.86; s.spool = 0.65; s.whistle = 0.85;
    s.inLevel = 0.24; s.mechLevel = 0.24; s.block = {{700, 1600, 3000}};
    s.exNoise = 0.65; s.intakeHiss = 0.50; s.turboHiss = 0.50;
    s.mass = 1650; s.vmax = 255; s.gears = 6; s.spread = 3.7; s.shiftTime = 0.24; s.grip = 0.78;
});
