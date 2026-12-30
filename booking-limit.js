// Compare contact numbers without altering the customer's original stored phone.
// Argentine national numbers have ten digits; international mobile +54 9 and
// domestic trunk 0 / mobile 15 are dialing prefixes, not distinct identities.
export const ACTIVE_BOOKING_LIMIT=3;
export function bookingPhoneKeys(value){
  const raw=String(value??"").trim();
  let d=raw.replace(/\D/g,"");
  const foreign=raw.startsWith("+")||d.startsWith("00");
  if(d.startsWith("00"))d=d.slice(2);
  const keys=new Set(["number:"+d]);
  if(/^549\d{10}$/.test(d))d=d.slice(3);
  else if(/^54\d{10}$/.test(d))d=d.slice(2);
  else if(foreign)return keys;
  if(/^0\d{10}$/.test(d)||/^0\d{12}$/.test(d))d=d.slice(1);
  if(/^\d{10}$/.test(d))keys.add("ar:"+d);
  // Local Rosario landline/mobile forms where contact omits area code.
  if(/^\d{7}$/.test(d))keys.add("ar:341"+d);
  if(/^15\d{7}$/.test(d))keys.add("ar:341"+d.slice(2));
  if(/^\d{12}$/.test(d)){
    // Buenos Aires (11), other area codes of three or four digits.
    // Retain possible matches rather than treating ambiguous dialing formats
    // as independent identities. The plain ten-digit form is unambiguous.
    for(const n of [2,3,4]){
      const area=d.slice(0,n);
      if((n===2?area==="11":/^[2368]\d{2,3}$/.test(area))&&d.slice(n,n+2)==="15")
        keys.add("ar:"+area+d.slice(n+2));
    }
  }
  return keys;
}
export function sameBookingPhone(keys, other) {
  for(const key of bookingPhoneKeys(other))if(keys.has(key))return true;
  return false;
}
