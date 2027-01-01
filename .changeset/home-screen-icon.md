---
"@hyperwindmill/caretaker-cli": patch
---

The web server no longer refuses a phone that asks for the app's icon without saying which browser it is: over an `https` name, such as a Tailscale one, "Add to Home Screen" could leave the app without its icon.
