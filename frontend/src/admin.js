const statusMessage = document.getElementById("auth-status");
const loginForm = document.getElementById("login-form");
const loginButton = document.getElementById("login-button");
const loginError = document.getElementById("login-error");
const dashboard = document.getElementById("admin-dashboard");
const adminEmail = document.getElementById("admin-email");
const signOutButton = document.getElementById("sign-out-button");
let authStateVersion = 0;
let dashboardInitialization;

function showLogin(message = "") {
  statusMessage.hidden = true;
  dashboard.hidden = true;
  loginForm.hidden = false;
  loginError.textContent = message;
  loginError.hidden = !message;
}

function showStatus(message) {
  loginForm.hidden = true;
  dashboard.hidden = true;
  statusMessage.textContent = message;
  statusMessage.hidden = false;
}

async function initializeAdminPage() {
  try {
    const [{ auth, functions }, { onAuthStateChanged, signInWithEmailAndPassword, signOut }, { httpsCallable }] = await Promise.all([
      import("./firebase.js"),
      import("firebase/auth"),
      import("firebase/functions")
    ]);

    const verifyAdminAccess = httpsCallable(functions, "verifyAdminAccess");

    loginForm.hidden = false;
    statusMessage.hidden = true;

    onAuthStateChanged(auth, async (user) => {
      const stateVersion = ++authStateVersion;
      if (!user) {
        adminEmail.textContent = "";
        dashboard.hidden = true;
        loginForm.hidden = false;
        statusMessage.hidden = true;
        signOutButton.hidden = true;
        return;
      }

      signOutButton.hidden = false;
      showStatus("Verifying administrator privileges…");

      try {
        const tokenResult = await user.getIdTokenResult(true);
        if (stateVersion !== authStateVersion || auth.currentUser?.uid !== user.uid) {
          return;
        }
        if (tokenResult.claims.admin !== true) {
          showLogin("This account is not authorized to access the admin dashboard.");
          await signOut(auth);
          return;
        }

        const response = await verifyAdminAccess();
        if (stateVersion !== authStateVersion || auth.currentUser?.uid !== user.uid) {
          return;
        }
        if (response.data.uid !== user.uid) {
          throw new Error("The server returned an unexpected administrator identity.");
        }

        adminEmail.textContent = user.email || "Verified administrator";
        statusMessage.hidden = true;
        loginForm.hidden = true;
        dashboard.hidden = false;
        if (!dashboardInitialization) {
          dashboardInitialization = import("./admin-dashboard.js")
            .then(({ startAdminDashboard }) => startAdminDashboard({ auth, user }));
        }
      } catch (error) {
        if (stateVersion !== authStateVersion) return;
        console.error("Admin access verification failed.", error);
        if (error.code === "functions/permission-denied" ||
            error.code === "functions/unauthenticated") {
          showLogin("This account is not authorized to access the admin dashboard.");
          await signOut(auth);
          return;
        }
        showStatus("Could not verify admin access. Check your connection and try again.");
      }
    });

    loginForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      loginError.hidden = true;
      loginButton.disabled = true;

      try {
        const formData = new FormData(loginForm);
        await signInWithEmailAndPassword(
          auth,
          String(formData.get("email")).trim(),
          String(formData.get("password"))
        );
      } catch (error) {
        console.error("Admin sign-in failed.", error);
        showLogin("Unable to sign in. Check your credentials or contact the administrator.");
      } finally {
        loginButton.disabled = false;
      }
    });

    signOutButton.addEventListener("click", async () => {
      signOutButton.disabled = true;
      try {
        await signOut(auth);
      } catch (error) {
        console.error("Admin sign-out failed.", error);
        showStatus("Sign-out failed. Please retry.");
      } finally {
        signOutButton.disabled = false;
      }
    });
  } catch (error) {
    console.error("Could not initialize Firebase admin sign-in.", error);
    showStatus("Firebase is not configured. Configure the frontend Firebase environment and rebuild.");
  }
}

initializeAdminPage();
