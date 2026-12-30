import Svg, { Path } from 'react-native-svg';
import colors from './colors.ts';

type FolderPlusIconProps = {
  readonly color?: string;
};

export function FolderPlusIcon({ color = colors.text }: FolderPlusIconProps) {
  return (
    <Svg
      accessible={false}
      fill="none"
      height={24}
      stroke={color}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.5}
      viewBox="0 0 24 24"
      width={24}
    >
      <Path d="M12 10.5v6m3-3H9m4.06-7.19-2.38-2.38a1.5 1.5 0 0 0-2.12 0L7.94 6.31a1.5 1.5 0 0 1-1.06.44H4.5A2.25 2.25 0 0 0 2.25 9v7.5A2.25 2.25 0 0 0 4.5 18.75h15A2.25 2.25 0 0 0 21.75 16.5V9a2.25 2.25 0 0 0-2.25-2.25h-4.38a1.5 1.5 0 0 1-1.06-.44Z" />
    </Svg>
  );
}
