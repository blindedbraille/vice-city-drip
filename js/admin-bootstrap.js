try {
  await import("./admin.js");
} catch (error) {
  const status = document.querySelector("#cms-status");
  if (status) {
    status.textContent =
      "CMS initialization failed. Check Firebase configuration and network connection, then reload.";
    status.className = "error";
  }
  console.error("CMS initialization failed.", error?.code || "unknown");
}
