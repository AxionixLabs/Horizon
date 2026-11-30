/** Curated, locally served backgrounds. URLs alone do not preload the other days. */
export interface Sky {
  readonly id: string; readonly name: string; readonly credit: string; readonly source: string;
  readonly desktop: string; readonly desktop4k: string; readonly desktopUltra: string;
  readonly portrait: string; readonly portraitRetina: string;
}
export const skies = [
  {
    id: "milky-way", name: "银河", credit: "ESO/S. Brunier", source: "https://www.eso.org/public/images/eso0932a/",
    desktop: new URL("../assets/galaxy-background-2560.webp", import.meta.url).href,
    desktop4k: new URL("../assets/galaxy-background-4096.webp", import.meta.url).href,
    desktopUltra: new URL("../assets/galaxy-background-5600.webp", import.meta.url).href,
    portrait: new URL("../assets/galaxy-background-portrait-720.webp", import.meta.url).href,
    portraitRetina: new URL("../assets/galaxy-background-portrait-1440.webp", import.meta.url).href,
  },
  {
    id: "carina", name: "船底座星云", credit: "ESO/J. Emerson/M. Irwin/J. Lewis", source: "https://www.eso.org/public/images/eso1828a/",
    desktop: new URL("../assets/galaxy-background-carina-2560.webp", import.meta.url).href,
    desktop4k: new URL("../assets/galaxy-background-carina-4096.webp", import.meta.url).href,
    desktopUltra: new URL("../assets/galaxy-background-carina-5600.webp", import.meta.url).href,
    portrait: new URL("../assets/galaxy-background-carina-portrait-720.webp", import.meta.url).href,
    portraitRetina: new URL("../assets/galaxy-background-carina-portrait-1440.webp", import.meta.url).href,
  },
  {
    id: "m78", name: "M78 反射星云", credit: "ESO/Igor Chekalin", source: "https://www.eso.org/public/images/eso1105a/",
    desktop: new URL("../assets/galaxy-background-m78-2560.webp", import.meta.url).href,
    desktop4k: new URL("../assets/galaxy-background-m78-4096.webp", import.meta.url).href,
    desktopUltra: new URL("../assets/galaxy-background-m78-5600.webp", import.meta.url).href,
    portrait: new URL("../assets/galaxy-background-m78-portrait-720.webp", import.meta.url).href,
    portraitRetina: new URL("../assets/galaxy-background-m78-portrait-1440.webp", import.meta.url).href,
  },
  {
    id: "orion", name: "猎户座星云", credit: "ESO/Igor Chekalin", source: "https://www.eso.org/public/images/eso1103a/",
    desktop: new URL("../assets/galaxy-background-orion-2560.webp", import.meta.url).href,
    desktop4k: new URL("../assets/galaxy-background-orion-4096.webp", import.meta.url).href,
    desktopUltra: new URL("../assets/galaxy-background-orion-5600.webp", import.meta.url).href,
    portrait: new URL("../assets/galaxy-background-orion-portrait-720.webp", import.meta.url).href,
    portraitRetina: new URL("../assets/galaxy-background-orion-portrait-1440.webp", import.meta.url).href,
  },
  {
    id: "ophiuchus", name: "蛇夫座恒星形成区", credit: "NASA/JPL-Caltech/WISE Team", source: "https://www.eso.org/public/images/eso1234c/",
    desktop: new URL("../assets/galaxy-background-ophiuchus-2560.webp", import.meta.url).href,
    desktop4k: new URL("../assets/galaxy-background-ophiuchus-4096.webp", import.meta.url).href,
    desktopUltra: new URL("../assets/galaxy-background-ophiuchus-5600.webp", import.meta.url).href,
    portrait: new URL("../assets/galaxy-background-ophiuchus-portrait-720.webp", import.meta.url).href,
    portraitRetina: new URL("../assets/galaxy-background-ophiuchus-portrait-1440.webp", import.meta.url).href,
  },
  {
    id: "gum15", name: "Gum 15 星云", credit: "ESO", source: "https://www.eso.org/public/images/eso1420a/",
    desktop: new URL("../assets/galaxy-background-gum15-2560.webp", import.meta.url).href,
    desktop4k: new URL("../assets/galaxy-background-gum15-4096.webp", import.meta.url).href,
    desktopUltra: new URL("../assets/galaxy-background-gum15-5600.webp", import.meta.url).href,
    portrait: new URL("../assets/galaxy-background-gum15-portrait-720.webp", import.meta.url).href,
    portraitRetina: new URL("../assets/galaxy-background-gum15-portrait-1440.webp", import.meta.url).href,
  },
] as const satisfies readonly Sky[];
