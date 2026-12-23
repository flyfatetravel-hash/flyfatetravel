"use strict";
// Local configuration only. Do not send mail, contact a gateway or read customer records.
const {validateOrigin}=require("../server");
const {createGateway}=require("../lib/gateway");
const {mailbox}=require("../lib/verification");
const config=require("../config");
function review(env=process.env){
  const issues=[];
  const mode=env.FLYFATE_PAYMENTS || (env.PUBLIC_URL?"enquiry":"demo");
  let origin="";
  try {origin=validateOrigin(env.PUBLIC_URL)} catch {issues.push("Correct PUBLIC_URL. Use a single HTTPS origin without a path.")}
  if(!env.PUBLIC_URL)issues.push("No public site configured. The default installation runs locally.");
  try {
    if(!mailbox(config.agencyEmail,env)) issues.push("Set up verification email. Accounts and guest submission require a working sender.");
  } catch {issues.push("Mail module unavailable. Install the locked dependencies.")}
  try{
    createGateway({mode,account:env.RAZORPAY_ACCOUNT_ID,key:env.RAZORPAY_KEY_ID,secret:env.RAZORPAY_KEY_SECRET,webhook:env.RAZORPAY_WEBHOOK_SECRET},origin);
    if(!["links","live"].includes(mode)) issues.push("No live payment collection. See PAYMENTS.md for the merchant setup.");
  }catch {issues.push("Payment settings are incomplete or inconsistent. Check PAYMENTS.md.")}
  if(env.PUBLIC_URL && mode==="demo")issues.push("Use enquiry mode instead of practice checkout for a public preview.");
  return issues;
}
if(require.main===module){
  const issues=review();
  console.log("Flyfate configuration review for paid bookings");
  for(const item of issues)console.log(" - "+item);
  if(issues.length)process.exitCode=1;
  else console.log("Local settings are present. External service checks are still required.");
  console.log("Confirm delivery, supplier inventory, fulfilment and payment reconciliation before selling. This check makes no network requests.");
}
module.exports={review};
