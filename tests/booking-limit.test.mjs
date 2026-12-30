import test from "node:test";
import assert from "node:assert/strict";
import {bookingPhoneKeys,sameBookingPhone} from "../booking-limit.js";
test("Argentine Rosario variants compare equal, unrelated numbers stay separate",()=>{
 const numbers=["3415550101","03415550101","+54 341 5550101","+54 9 341 5550101","5493415550101","005493415550101","0341 15 5550101","(341) 15-5550101","5550101","155550101"];
 for(const a of numbers)for(const b of numbers)assert(sameBookingPhone(bookingPhoneKeys(a),b),a+" / "+b);
 for(const other of ["3415550102","+54 9 351 5550101","+598 99 555010","3415550100"])assert(!sameBookingPhone(bookingPhoneKeys(numbers[0]),other),other);
});
test("Buenos Aires and four-digit area prefixes compare equal",()=>{
 for(const [a,b] of [["011 15 55550101","+54 9 11 55550101"],["02901 15 555001","+54 9 2901 555001"]])assert(sameBookingPhone(bookingPhoneKeys(a),b));
});
