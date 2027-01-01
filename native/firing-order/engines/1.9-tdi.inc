add("1.9 TDI", "1.9 L pump-injector diesel, clatter and early boost", [](EngineSpec& s) {
    s.reductionStart = true; s.coldTurns = 2.4; s.startFast = 60; s.startFlare = 0.1; s.startOpen = 1; s.startLoud = 1.5;
    s.diesel = true;
    s.cyl = layout(even(4), {0}, {0.24, 0.20, 0.21, 0.25});    // fires 1-3-4-2 into a short log manifold
    s.litres = 1.9; s.boreStroke = 0.83; s.compression = 19; s.idle = 900; s.redline = 4700; s.inertia = 0.15;
    s.breath = 0.85; s.evo = 128; s.evc = 372; s.ivo = 348; s.ivc = 578; s.burnVar = 0.05;
    s.headerDia = 0.036;
    s.exhaust = {{0.15, 0.045, 2800, 0.84}, {1.9, 0.055, 5500, 0.97}, {0.50, 0.160, 2400, 0.93}, {0.60, 0.054, 6000, 0.97}};
    s.steep = 0.8; s.blown = Blown::Turbo; s.boostBar = 1.2; s.spool = 0.75; s.whistle = 1.4;
    s.inLevel = 0.32; s.mechLevel = 0.50; s.pumpInjector = true;
    s.topVar = 0.5; s.exNoise = 0.6; s.intakeHiss = 0.6;
    s.mass = 1350; s.vmax = 210; s.gears = 6; s.spread = 5.6; s.shiftTime = 0.25;    // long gears: tops out near 200 km/h
    s.block = {{800, 1750, 3300}};
    s.grip = 0.65;                             // front-wheel drive
});
