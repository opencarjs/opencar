add("Semi-truck Diesel", "13 L turbo six, clatter and whistle", [](EngineSpec& s) {
    s.reductionStart = true; s.coldTurns = 2.5; s.startFast = 0; s.startFlare = 0; s.startOpen = 1; s.startLoud = 1.9;
    s.starterGear = 0.5; s.starterDull = 2500;
    s.diesel = true;
    s.cyl = layout(even(6), {0}, {0.40, 0.45, 0.50, 0.42, 0.48, 0.52});
    s.litres = 13; s.boreStroke = 0.81; s.compression = 16.5; s.idle = 600; s.redline = 2150; s.inertia = 3.4;
    s.evo = 126; s.evc = 372; s.ivo = 348; s.ivc = 580; s.burnVar = 0.05; s.friction = 1.3;
    s.headerDia = 0.055;
    s.exhaust = {{0.25, 0.080, 2600, 0.85}, {2.2, 0.127, 5000, 0.97}, {0.9, 0.260, 2200, 0.93}, {1.6, 0.127, 5000, 0.97}};
    s.steep = 0.8; s.blown = Blown::Turbo; s.boostBar = 1.9; s.spool = 1.9; s.whistle = 1.8; s.plenum = 12;
    s.inLevel = 0.30; s.mechLevel = 0.62; s.mass = 17000; s.vmax = 105; s.gears = 9; s.spread = 7.5; s.shiftTime = 0.45;
    s.block = {{620, 1450, 2700}};
    s.grip = 0.35; s.pedalTime = 0.30;
});
