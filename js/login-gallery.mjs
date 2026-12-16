const photographs = [
  "images/outfits/Jason/betta_rdr2-fit-jason.jpg",
  "images/outfits/Jason/giobiwanx-fit-jason.jpg",
  "images/outfits/Jason/leonida-nights-fit-jason.jpg",
  "images/outfits/Jason/mydadhatesmemes-fit-jason.jpg",
  "images/outfits/Jason/SaasBee-fit-jason.jpg",
  "images/outfits/Jason/spideymasc-fit-jason.jpg",
  "images/outfits/Jason/starlesstides-fit-jason.jpg",
  "images/outfits/Lucia/90s-hip-hop-fit-lucia.jpg",
  "images/outfits/Lucia/gemothy-fit-lucia.jpg",
  "images/outfits/Lucia/orange-dreadsicle-racing-fit-lucia.jpg",
  "images/outfits/Lucia/otwpetal-fit.jpg",
  "images/outfits/Lucia/PLuZArtworks-fit-lucia.jpg",
  "images/outfits/Lucia/ViceCityBaddie-fit-lucia.jpg",
  "images/outfits/Lucia/xbanksiex-fit-lucia.jpg"
];

const viewport = document.querySelector("#login-gallery");
const gallery = document.querySelector(".login-gallery");
const toggle = document.querySelector("#gallery-motion-toggle");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const slots = [];
let userPaused = false;
let generation = 0;

const columns = [
  photographs.filter((_, index) => index % 3 === 0),
  photographs.filter((_, index) => index % 3 === 1),
  photographs.filter((_, index) => index % 3 === 2)
];

columns.forEach((images, columnIndex) => {
  const column = document.createElement("div");
  column.className = "login-gallery__column";
  const track = document.createElement("div");
  track.className = "login-gallery__track";
  track.style.setProperty("--duration", `${[72, 83, 94][columnIndex]}s`);
  const columnSlots = images.map((src) => ({ src, active: 0, copies: [], timer: 0 }));
  slots.push(...columnSlots);

  for (let copy = 0; copy < 2; copy += 1) {
    const group = document.createElement("div");
    group.className = "login-gallery__group";
    columnSlots.forEach((slot) => {
      const photo = document.createElement("div");
      photo.className = "login-gallery__photo";
      const layers = [document.createElement("img"), document.createElement("img")];
      layers.forEach((image) => {
        image.alt = "";
        image.decoding = "async";
        image.src = slot.src;
        photo.append(image);
      });
      layers[0].classList.add("is-visible");
      slot.copies.push(layers);
      group.append(photo);
    });
    track.append(group);
  }
  column.append(track);
  viewport.append(column);
});

function isPlaying() {
  return !userPaused && !document.hidden && !reducedMotion.matches;
}

function schedule(slot, currentGeneration) {
  if (!isPlaying()) return;
  slot.timer = window.setTimeout(async () => {
    const choices = photographs.filter((source) => source !== slot.src);
    const source = choices[Math.floor(Math.random() * choices.length)];
    const preload = new Image();
    preload.src = source;
    try {
      await preload.decode();
      if (!isPlaying() || currentGeneration !== generation) return;
      const next = 1 - slot.active;
      const previous = slot.active;
      slot.copies.forEach((layers) => {
        layers[next].src = source;
        layers[previous].classList.remove("is-front");
        layers[next].classList.add("is-front");
        layers[next].classList.add("is-visible");
      });
      window.setTimeout(() => {
        slot.copies.forEach((layers) => layers[previous].classList.remove("is-visible"));
      }, 1600);
      slot.src = source;
      slot.active = next;
    } catch (error) {
      console.warn("Unable to load gallery image:", source, error);
    }
    if (currentGeneration === generation) schedule(slot, currentGeneration);
  }, 6000 + Math.random() * 6000);
}

function syncMotion() {
  generation += 1;
  slots.forEach((slot) => clearTimeout(slot.timer));
  const playing = isPlaying();
  gallery.classList.toggle("is-paused", !playing);
  toggle.disabled = reducedMotion.matches;
  toggle.setAttribute("aria-pressed", String(userPaused));
  const label = reducedMotion.matches ? "Gallery motion disabled" : userPaused ? "Play gallery" : "Pause gallery";
  toggle.setAttribute("aria-label", label);
  toggle.querySelector("span").textContent = label;
  toggle.querySelector("i").classList.toggle("fa-play", userPaused || reducedMotion.matches);
  toggle.querySelector("i").classList.toggle("fa-pause", !userPaused && !reducedMotion.matches);
  if (playing) slots.forEach((slot) => schedule(slot, generation));
}

toggle.addEventListener("click", () => {
  userPaused = !userPaused;
  syncMotion();
});
document.addEventListener("visibilitychange", syncMotion);
reducedMotion.addEventListener("change", syncMotion);
syncMotion();
