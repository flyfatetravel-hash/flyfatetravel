// Public configuration. Keep private credentials out of this file.
const FLYFATE_CONFIG = {
  agencyEmail: "flyfatetravel@gmail.com",
  cabContact: {
    contactName: "Flyfate Travel Agency",
    phone: "",
    email: "flyfatetravel@gmail.com",
    hours: "",
    note: "",
  },
  api: { mode: "simulated", flightsUrl: "", trainsUrl: "", busesUrl: "", refreshIntervalSec: 45 },
};
if (typeof module !== "undefined") module.exports = FLYFATE_CONFIG;
