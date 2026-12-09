// Node-only startup tweaks (loaded from instrumentation.ts).
import dns from "node:dns";
import net from "node:net";

// Node tries IPv6 and IPv4 with only 250 ms per attempt. On networks with broken IPv6 and a slow
// IPv4 handshake, every outbound fetch (Google OAuth, the AI server) then fails with ETIMEDOUT.
net.setDefaultAutoSelectFamilyAttemptTimeout(2000);
dns.setDefaultResultOrder("ipv4first");
