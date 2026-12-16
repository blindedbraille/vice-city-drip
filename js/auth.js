import { auth } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

const ADMIN_UID = "mnA952pP1qNEzJwTM5Yac3tZSJd2";

export async function login(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export function isAdministrator(user) {
  return Boolean(user && user.uid === ADMIN_UID);
}

export async function logout() {
  await signOut(auth);
}

export function observeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}
