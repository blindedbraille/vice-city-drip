import { initRollingCtas } from "./cta-roll.mjs";

const form = document.querySelector("#login-form");
const emailInput = document.querySelector("#email");
const passwordInput = document.querySelector("#password");
const passwordToggle = document.querySelector("#password-toggle");
const button = document.querySelector("#login-button");
const message = document.querySelector("#login-message");
let isSubmitting = false;
initRollingCtas();

function setLoading(loading) {
  isSubmitting = loading;
  button.disabled = loading;
  button.querySelector(".cta-roll__layer").textContent = loading ? "Signing in..." : "Sign In";
  emailInput.disabled = loading;
  passwordInput.disabled = loading;
  if (passwordToggle) passwordToggle.disabled = loading;
}

passwordToggle?.addEventListener("click", () => {
  const reveal = passwordInput.type === "password";
  passwordInput.type = reveal ? "text" : "password";
  passwordToggle.querySelector("i").classList.toggle("fa-eye", !reveal);
  passwordToggle.querySelector("i").classList.toggle("fa-eye-slash", reveal);
  passwordToggle.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
  passwordToggle.setAttribute("aria-pressed", String(reveal));
  passwordInput.focus();
});

function getLoginErrorMessage(error) {
  const code = error?.code || "";

  if (code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found") {
    return "Incorrect email or password.";
  }
  if (code === "auth/invalid-email") {
    return "Enter a valid email address.";
  }
  if (code === "auth/user-disabled") {
    return "This administrator account has been disabled.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many login attempts. Wait and try again.";
  }
  if (code === "auth/unauthorized-domain") {
    return "This website domain is not authorized in Firebase Authentication.";
  }
  if (code === "auth/network-request-failed") {
    return "Unable to connect. Check your network connection.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Email/password authentication is not enabled in Firebase.";
  }
  if (code === "auth/api-key-not-valid" ||
      code === "auth/configuration-not-found" ||
      code === "auth/invalid-api-key") {
    return "Firebase configuration error. Verify the Firebase web app settings.";
  }
  return "Login failed. Verify the account and Firebase configuration.";
}

let authApi;
try {
  authApi = await import("./auth.js");
} catch (error) {
  message.textContent =
    "Firebase Authentication could not initialize. Check the Firebase configuration and network connection, then reload.";
  message.className = "error";
  button.disabled = true;
  console.error("Firebase Authentication initialization failed.", error?.code || "unknown");
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isSubmitting || !authApi) return;

  message.textContent = "";
  message.className = "";

  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !password) {
    message.textContent = "Enter both your email and password.";
    message.className = "error";
    (!email ? emailInput : passwordInput).focus();
    return;
  }

  setLoading(true);

  try {
    const credential = await authApi.login(email, password);
    if (!authApi.isAdministrator(credential.user)) {
      await authApi.logout();
      message.textContent = "This account is not authorized to manage Vice City Drip.";
      message.className = "error";
      setLoading(false);
      return;
    }
    location.href = "admin.html";
  } catch (error) {
    message.textContent = getLoginErrorMessage(error);
    message.className = "error";
    setLoading(false);
  }
});
