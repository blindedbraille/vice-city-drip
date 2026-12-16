import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

// Replace this placeholder object with the web app configuration from Firebase.
const firebaseConfig = {
    apiKey: "AIzaSyCUjKGfbWY4LbJihgYTCR2bKagbXfn0r8U",
    authDomain: "vice-city-drip-demo.firebaseapp.com",
    databaseURL: "https://vice-city-drip-demo-default-rtdb.firebaseio.com",
    projectId: "vice-city-drip-demo",
    storageBucket: "vice-city-drip-demo.firebasestorage.app",
    messagingSenderId: "449036124138",
    appId: "1:449036124138:web:297128ce09a8d9d0eb7c93"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getDatabase(app);
