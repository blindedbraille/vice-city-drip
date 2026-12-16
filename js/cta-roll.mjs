export function initRollingCtas(root = document) {
  root.querySelectorAll(".cta-animated, [data-roll-text]").forEach((element) => {
    if (element.querySelector(":scope > .cta-roll")) return;
    const roll = document.createElement("span");
    const original = document.createElement("span");
    const duplicate = document.createElement("span");
    roll.className = "cta-roll";
    original.className = "cta-roll__layer";
    duplicate.className = "cta-roll__layer cta-roll__layer--duplicate";
    duplicate.setAttribute("aria-hidden", "true");
    original.append(...element.childNodes);
    const sync = () => duplicate.replaceChildren(...[...original.childNodes].map((node) => node.cloneNode(true)));
    sync();
    new MutationObserver(sync).observe(original, {
      childList: true, subtree: true, characterData: true, attributes: true
    });
    roll.append(original, duplicate);
    element.append(roll);
  });
}

export function setRollingCtaText(element, text) {
  const label = element.querySelector(".cta-roll__layer");
  if (label) label.textContent = text;
  else element.textContent = text;
}
