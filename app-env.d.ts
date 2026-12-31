/// <reference types="fbtee/ReactTypes.d.ts" />

declare module '*.css' {
  const content: string;
  export default content;
}

declare module '*.png' {
  const content: import('react-native').ImageSourcePropType;
  export default content;
}
