import Svg, { Path } from 'react-native-svg';
import colors from './colors.ts';

export function ChevronLeftIcon() {
  return (
    <Svg fill="none" height={24} viewBox="0 0 24 24" width={24}>
      <Path
        d="M15.75 19.5 8.25 12l7.5-7.5"
        stroke={colors.text}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
      />
    </Svg>
  );
}
