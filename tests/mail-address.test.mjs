import assert from "node:assert/strict";
import {test} from "node:test";
import {validBookingEmail} from "../mail-address.js";
for(const address of ["ana+turno@gmail.com","a.b@example.com.ar","x@xn--bcher-kva.de"])test("accept "+address,()=>assert(validBookingEmail(address)));
for(const address of ["","a","a@@b.com",".a@b.com","a..b@c.com","a@-b.com","a@b-.com","a@b..com","a@b.c","a@b.com\nBcc:x@y.com","a".repeat(65)+"@b.com"])test("reject "+JSON.stringify(address),()=>assert(!validBookingEmail(address)));
