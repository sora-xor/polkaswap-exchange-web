Checks of docs/reports/smart-control, third pass. Usage, from the repository root:
  DATA=/some/empty/folder; G=./scripts/bots/smart-viability-guard.mjs
  mkdir "$DATA/data"; for f in dump dump2 brute; do node --import $G --import tsx docs/reports/smart-viability/verification/decision/$f.ts "$DATA/data"; done
  VERIFY="$DATA" python3 -I docs/reports/smart-viability/verification/decision/NAME.py
dump.ts writes prices, books, lots and signed minimums of the development starts. dump2.ts and brute.ts call the study's own code.
dp.py holds my own programs (floats, own grid). results.txt is the output of all scripts:
  prefix      each protocol version is the start of the present file        brute      exhaustive search against the exact programs
  thresholds  lowest acceptable sale prices                                 goal       first covering offer against the best program
  hold        holding time in the 7 h model                                 exitcheck  receipts of the scored exit against the table
  inside      loss of the shipped exit in the model                         band       entry bands and session values
  enter       p, g, L, values, leave one start out, bootstrap               user       one user, forced sale
  cells       the same by depth and haircut
ledger-attacks.ts tries the corrected ledger validator, output in ../ledger-3.json. No arguments.
