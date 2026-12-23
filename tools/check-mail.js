"use strict";
const { mailbox } = require("../lib/verification");
const sender = mailbox(require("../config").agencyEmail);
if (!sender) {
  console.error("Email is not configured. Follow the Email verification section in README.md.");
  process.exitCode = 1;
} else
  sender
    .verify()
    .then(() =>
      console.log(
        "SMTP login succeeded. No email was sent. Test receipt with your own address before launch.",
      ),
    )
    .catch((e) => {
      console.error(
        "SMTP check failed.",
        e.code === "EAUTH"
          ? "Check the sender and its app password."
          : "Check SMTP configuration and connectivity.",
      );
      process.exitCode = 1;
    });
