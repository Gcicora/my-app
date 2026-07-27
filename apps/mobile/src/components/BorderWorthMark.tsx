/**
 * BorderWorth brand mark.
 *
 * An original vector mark: a price tag whose punch-hole sits on a dashed border
 * line, with a simplified maple leaf inside the tag. It reads as "what this
 * costs, at the border" — the whole product in one glyph.
 *
 * Drawn with react-native-svg rather than shipped as a PNG so it scales
 * cleanly, follows the theme, and stays trivially replaceable: swap this one
 * component and the branding changes everywhere.
 */

import Svg, { Path, Circle, Line, G } from 'react-native-svg';
import { BRAND } from '@borderworth/config';
import { useTheme } from '@/theme/ThemeProvider';

interface Props {
  readonly size?: number;
  /** Overrides the tag colour; defaults to the theme's primary. */
  readonly tagColor?: string;
  readonly leafColor?: string;
  readonly showBorderLine?: boolean;
}

export function BorderWorthMark({
  size = 48,
  tagColor,
  leafColor = BRAND.colors.maple,
  showBorderLine = true,
}: Props): React.JSX.Element {
  const { theme } = useTheme();
  const tag = tagColor ?? theme.colors.primary;

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      accessibilityRole="image"
      accessibilityLabel={BRAND.name}
    >
      {/* Dashed border line running behind the tag — the 49th parallel. */}
      {showBorderLine ? (
        <Line
          x1="2"
          y1="14"
          x2="62"
          y2="14"
          stroke={theme.colors.borderStrong}
          strokeWidth={2}
          strokeDasharray="5 4"
          strokeLinecap="round"
        />
      ) : null}

      <G>
        {/* Price tag body: a rounded pentagon, point down-right. */}
        <Path
          d="M30 6 H52 a6 6 0 0 1 6 6 V34 a6 6 0 0 1 -1.76 4.24 L36.24 58.24 a6 6 0 0 1 -8.48 0 L5.76 36.24 a6 6 0 0 1 0 -8.48 L25.76 7.76 A6 6 0 0 1 30 6 Z"
          fill={tag}
        />
        {/* Punch hole, sitting on the border line. */}
        <Circle cx="46" cy="18" r="5" fill={theme.colors.background} />

        {/* Simplified maple leaf, centred in the tag body. */}
        <Path
          d="M28 24 L30.2 30.2 L36 28.4 L33.4 33.6 L39 35.4 L33 37.6 L34.4 41.4 L29 40.2 L28.6 45.6 L26.8 41.6 L21.8 44 L23.6 38.8 L18 37.4 L22.8 34.2 L19.4 29.6 L25.4 30.6 Z"
          fill={leafColor}
        />
      </G>
    </Svg>
  );
}

/** Compact version for tab bars and headers — no border line, tighter framing. */
export function BorderWorthGlyph({ size = 24 }: { size?: number }): React.JSX.Element {
  return <BorderWorthMark size={size} showBorderLine={false} />;
}
