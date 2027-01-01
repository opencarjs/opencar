add("3.0 V6 TDI", "3.0 L EA897 common-rail diesel, twin mufflers, 8-speed", [](EngineSpec& s) {
    s.coldTurns = 1.5; s.startFast = 40; s.startFlare = 0.05; s.startOpen = 1; s.startLoud = 0.95;
    s.starterGear = 0.6; s.starterDull = 2800; s.fadeCrank = true;
    s.diesel = true; s.commonRail = true;
    // Split crankpins let the 90-degree V6 fire every 120 degrees, alternating banks.
    s.cyl = layout(even(6), {0, 1}, {0.30, 0.32, 0.18, 0.20, 0.24, 0.26});
    s.litres = 2.967; s.boreStroke = 0.908; s.compression = 16; s.idle = 680; s.redline = 4900; s.inertia = 0.29;
    s.breath = 0.625; s.walls = 0.56; s.evo = 128; s.evc = 370; s.ivo = 350; s.ivc = 578; s.burnVar = 0.025;
    s.headerDia = 0.037;
    s.exhaust = {{0.18, 0.048, 1600, 0.81}, {1.85, 0.058, 5000, 0.97}, {0.55, 0.150, 1000, 0.90}, {0.45, 0.056, 5500, 0.97}};
    s.crossAfter = 0; s.crossMix = 0.25; s.stackSpacing = 0.45; s.steep = 0.38; s.deep = 1.2;
    s.blown = Blown::Turbo; s.boostBar = 1.8; s.spool = 0.75; s.whistle = 0.70;
    s.runnerLen = 0.38; s.plenum = 4.5; s.inLevel = 0.17; s.mechLevel = 0.26;
    s.exNoise = 0.75; s.intakeHiss = 0.5; s.turboHiss = 0.65;
    s.block = {{720, 1650, 2950}};
    s.mass = 1850; s.vmax = 260; s.gears = 8; s.spread = 7.1; s.shiftTime = 0.12;    // tops out near 250 km/h in eighth
    s.grip = 0.95;
});
