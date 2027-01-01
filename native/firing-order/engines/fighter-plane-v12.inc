add("Fighter-plane V12", "27 L supercharged, twelve open stub exhausts", [](EngineSpec& s) {
    s.reductionStart = true; s.coldTurns = 2; s.startFast = 60; s.startFlare = 0.2; s.startOpen = 1; s.startLoud = 1.2; s.startHiss = 0.25;
    s.starterGear = 0.5; s.starterDull = 1800;
    // Every cylinder exhales through its own short stack: twelve separate "banks".
    s.cyl = layout(even(12), {0, 11, 4, 7, 2, 9, 5, 6, 1, 10, 3, 8},
                   {0.22, 0.14, 0.19, 0.12, 0.17, 0.24, 0.15, 0.21, 0.13, 0.23, 0.16, 0.20});
    s.litres = 27; s.boreStroke = 0.9; s.compression = 6.0; s.idle = 600; s.redline = 3000; s.inertia = 8;
    s.evo = 109; s.evc = 388; s.ivo = 333; s.ivc = 598; s.burnVar = 0.70; s.burnDur = 58;
    s.headerDia = 0.062;
    s.exhaust = {{0.14, 0.078, 11000, 0.95}};
    s.steep = 1.65; s.crackle = 0.15; s.exNoise = 0.1; s.airHz = 3800; s.deep = 0.25;
    s.stackSpacing = 0.09; s.intakeHiss = 0.25; s.plenum = 14; s.runnerLen = 0.4;
    s.blown = Blown::Roots; s.boostBar = 0.6; s.whistle = 0;
    s.inLevel = 0.09; s.mechLevel = 0.045; s.propeller = true; s.propGear = 0.477; s.propBlades = 4; s.propLevel = 0.5;
    s.block = {{600, 1300, 2600}};
    s.pedalTime = 0.8;
});
