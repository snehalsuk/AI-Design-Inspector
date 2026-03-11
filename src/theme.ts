import { extendTheme, theme as base } from "@chakra-ui/react"

export const theme = extendTheme({
  config: {
    initialColorMode: "dark",
    useSystemColorMode: false,
  },
  fonts: {
    heading: `${base.fonts?.heading}, ui-sans-serif, system-ui`,
    body: `${base.fonts?.body}, ui-sans-serif, system-ui`,
    mono: base.fonts?.mono,
  },
  styles: {
    global: {
      "html, body, #root": { height: "100%" },
      body: {
        color: "whiteAlpha.900",
        bg: "transparent",
      },
    },
  },
})
