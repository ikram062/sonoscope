import type React from "react";
import { layout, theme } from "../theme";

/**
 * A floating browser window, like the one in the app's own hero: 16px corners,
 * a 1px hairline border and a large soft shadow on the dark background.
 */
export const BrowserWindow: React.FC<{
  label: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
}> = ({ label, children, style }) => {
  const contentHeight = (layout.windowWidth * 9) / 16;
  return (
    <div
      style={{
        width: layout.windowWidth,
        height: layout.barHeight + contentHeight,
        borderRadius: 16,
        border: `1px solid ${theme.hairline}`,
        background: "#0b0b10",
        boxShadow:
          "0 60px 140px -20px rgba(0,0,0,0.85), 0 24px 60px -12px rgba(0,0,0,0.6), inset 0 1px 0 rgba(244,241,234,0.04)",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        ...style,
      }}
    >
      <div
        style={{
          height: layout.barHeight,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          gap: 8,
          paddingLeft: 16,
          borderBottom: `1px solid ${theme.hairline}`,
          background: "rgba(244,241,234,0.02)",
        }}
      >
        {[0, 1, 2].map((i) => (
          <span key={i} style={{ width: 10, height: 10, borderRadius: 5, background: "rgba(244,241,234,0.12)" }} />
        ))}
        <span
          style={{
            marginLeft: 14,
            fontFamily: theme.mono,
            fontSize: 13,
            letterSpacing: "0.02em",
            color: "rgba(244,241,234,0.42)",
          }}
        >
          {label}
        </span>
      </div>
      <div style={{ position: "relative", width: layout.windowWidth, height: contentHeight, overflow: "hidden" }}>
        {children}
      </div>
    </div>
  );
};
