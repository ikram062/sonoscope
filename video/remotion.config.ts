import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(100);
Config.setOverwriteOutput(true);
// @remotion/effects (vignette, grain) use WebGL2.
Config.setChromiumOpenGlRenderer("angle");
