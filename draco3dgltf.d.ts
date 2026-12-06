// The package ships no types; compress.ts only passes its two module factories to gltf-transform.
declare module 'draco3dgltf' {
  const draco3d: { createDecoderModule(): Promise<object>; createEncoderModule(): Promise<object> }
  export default draco3d
}
