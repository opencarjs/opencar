add("Marine Diesel I6", "120 L turbo six, four-blade ship propeller", [](EngineSpec& s) {
    s.reductionStart = true; s.coldTurns = 2; s.startFast = 0; s.startFlare = 0; s.startOpen = 1; s.startLoud = 1.8;
    s.starterGear = 0.35; s.starterDull = 1400;
    s.diesel = true;
    s.cyl = layout(even(6), {0}, {1.55, 1.20, 0.85, 1.55, 1.20, 0.85});    // 1-5-3-6-2-4, turbo between 3 and 4
    s.litres = 120; s.boreStroke = 0.78; s.compression = 16; s.idle = 300; s.redline = 900; s.inertia = 160;
    s.evo = 127; s.evc = 388; s.ivo = 332; s.ivc = 575; s.burnVar = 0.05; s.walls = 0.55;
    s.headerDia = 0.12;
    s.exhaust = {{0.65, 0.18, 2200, 0.85}, {3.8, 0.30, 4000, 0.97}, {1.8, 0.65, 1600, 0.93}, {3.2, 0.30, 4000, 0.97}};
    s.steep = 0.65; s.deep = 1.6; s.exNoise = 0.65; s.airHz = 3600;
    s.runnerLen = 0.8; s.plenum = 110; s.ductLen = 1.2;
    s.blown = Blown::Turbo; s.boostBar = 2.2; s.spool = 2.2; s.whistle = 5.5;
    s.inLevel = 0.22; s.mechLevel = 0.11; s.block = {{320, 780, 1550}};
    s.propeller = true; s.propGear = 0.25; s.propBlades = 4; s.propLevel = 0.25;
    s.pedalTime = 0.8;
});
