import { cutSentences, cutBlocks } from "../worker/cut.js";
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) { fails++; console.log("FAIL", name, "\n  got ", JSON.stringify(got), "\n  want", JSON.stringify(want)); } else console.log("ok  ", name); };
eq("plain", cutSentences("One thing. Two things? Three!"), ["One thing.", "Two things?", "Three!"]);
eq("abbrev", cutSentences("We met Dr. Hale at 5 p.m. on the hill. He left."), ["We met Dr. Hale at 5 p.m. on the hill.", "He left."]);
eq("initial", cutSentences("A note by M. Minsky follows. It is short."), ["A note by M. Minsky follows.", "It is short."]);
eq("pronoun I", cutSentences("So did I. Then we left."), ["So did I.", "Then we left."]);
eq("quote end", cutSentences("She said “go.” Then she went."), ["She said “go.”", "Then she went."]);
eq("quote mid", cutSentences("\"Why?\" he asked. \"Because.\""), ["\"Why?\" he asked.", "\"Because.\""]);
eq("ellipsis lower", cutSentences("It went on... and on. Done."), ["It went on... and on.", "Done."]);
eq("decimal", cutSentences("It cost 3.5 units. Fine."), ["It cost 3.5 units.", "Fine."]);
eq("inline attribution", cutSentences("Keep it plain, but not plainer. —A. Writer"), ["Keep it plain, but not plainer. —A. Writer"]);
eq("block attribution", cutBlocks(["Keep it plain, but not plainer.", "—A. Writer", "First real line. Second one."]).map(l => [l.para, l.pos, l.text]),
  [[1,1,"Keep it plain, but not plainer. —A. Writer"],[2,1,"First real line."],[2,2,"Second one."]]);
eq("whitespace", cutBlocks(["  spaced \n out   text.  More. ", "", "   "]).map(l => l.text), ["spaced out text.", "More."]);
eq("e.g.", cutSentences("Use tools, e.g. Hammers, when needed. Stop."), ["Use tools, e.g. Hammers, when needed.", "Stop."]);
eq("refs ride along", cutBlocks([{ text: "One. Two.", ref: "00:00:01,000 --> 00:00:02,000" }, "Plain."]).map(l => [l.para, l.pos, l.text, l.ref]),
  [[1,1,"One.","00:00:01,000 --> 00:00:02,000"],[1,2,"Two.","00:00:01,000 --> 00:00:02,000"],[2,1,"Plain.",null]]);
console.log(fails ? `\n${fails} FAILED` : "\nall cutter tests passed");
process.exit(fails ? 1 : 0);
