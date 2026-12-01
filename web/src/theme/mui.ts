import { createTheme } from "@mui/material/styles";
import { palette } from "../lib/sonoscope";

/** Material UI in sonoscope's palette. Used for sliders, tooltips and menus. */
export const muiTheme = createTheme({
  palette: {
    mode: "dark",
    primary: { main: palette.brand, contrastText: "#0a0a0b" },
    background: { default: "#0a0a0b", paper: "#19191c" },
    text: { primary: palette.paper, secondary: "rgba(237,237,239,.55)" },
    divider: "rgba(255,255,255,.08)",
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: '"Geist Variable", ui-sans-serif, system-ui, sans-serif',
    button: { textTransform: "none", fontWeight: 500 },
  },
  components: {
    MuiSlider: {
      defaultProps: { size: "small" },
      styleOverrides: {
        root: {
          height: 4,
          padding: "13px 0",
          "&.Mui-disabled": { opacity: 0.35 },
        },
        rail: { opacity: 1, backgroundColor: "rgba(255,255,255,.08)" },
        track: {
          border: 0,
          background: "var(--slider-fill, " + palette.brand + ")",
        },
        thumb: {
          width: 12,
          height: 12,
          backgroundColor: palette.paper,
          boxShadow: "none",
          transition: "box-shadow .15s",
          "&::before": { display: "none" },
          "&:hover, &.Mui-focusVisible, &.Mui-active": {
            boxShadow: "0 0 0 5px rgba(255,255,255,.12)",
          },
        },
        valueLabel: {
          fontFamily: '"Geist Mono Variable", ui-monospace, monospace',
          fontSize: 11,
          padding: "3px 7px",
          borderRadius: 6,
          background: "#19191c",
          border: "1px solid rgba(255,255,255,.1)",
        },
      },
    },
    MuiTooltip: {
      defaultProps: { enterDelay: 300, disableInteractive: true },
      styleOverrides: {
        tooltip: {
          fontSize: 12,
          fontWeight: 500,
          padding: "6px 10px",
          borderRadius: 6,
          color: palette.paper,
          background: "#19191c",
          border: "1px solid rgba(255,255,255,.1)",
        },
        arrow: { color: "#19191c" },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: {
          marginTop: 8,
          minWidth: 190,
          borderRadius: 8,
          backgroundImage: "none",
          background: "#19191c",
          border: "1px solid rgba(255,255,255,.09)",
          boxShadow: "0 12px 30px rgba(0,0,0,.5)",
        },
        list: { padding: 6 },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          fontSize: 13,
          borderRadius: 5,
          gap: 10,
          minHeight: 36,
          "&.Mui-selected, &.Mui-selected:hover": { background: "rgba(255,255,255,.06)" },
        },
      },
    },
  },
});
