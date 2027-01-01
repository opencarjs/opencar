/** Bundlers turn this import into the address of the file. */
declare module '*.glb' {
  const url: string;
  export default url;
}
declare module '*.webp' {
  const url: string;
  export default url;
}
