// The media element state of HTMLMediaElement (HTML, "media elements").
// Sandom fetches, decodes and plays no media, so an element never starts
// the resource selection algorithm: it stays in the state that the media
// element load algorithm leaves without a source (NETWORK_EMPTY,
// HAVE_NOTHING, no current source, no error). load() without a src
// attribute or a source child runs that algorithm, which changes nothing;
// with one, it throws, as Sandom cannot load the resource.

const NETWORK_EMPTY = 0;
const HAVE_NOTHING = 0;

function mediaSource(element) {
  if (element.hasAttribute("src")) return element.getAttribute("src");
  for (const child of element.children) {
    if (child.localName === "source") return child.getAttribute("src") ?? "a source element without src";
  }
  return null;
}

export const mediaElementRuntime = Object.freeze({
  mediaNetworkState: () => NETWORK_EMPTY,
  mediaReadyState: () => HAVE_NOTHING,
  mediaCurrentSrc: () => "",
  mediaError: () => null,
  loadMedia(element) {
    const source = mediaSource(element);
    if (source !== null) {
      throw new DOMException(
        `<${element.localName}>.load() of ${JSON.stringify(source)}: Sandom fetches and decodes no media; remove the source to empty the element`,
        "NotSupportedError",
      );
    }
  },
});
