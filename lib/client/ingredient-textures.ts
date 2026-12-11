export type TextureEntry = { url: string; avgColor: string | null }
/** Finished textures by normalised ingredient name. */
export type TextureMap = Record<string, TextureEntry>
