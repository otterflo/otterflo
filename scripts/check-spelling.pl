#!/usr/bin/env perl
# Fails when a tracked file uses a British spelling: colour, licence, centre,
# summarise, cancelled, grey and the like. Otterflo writes American English in
# code, comments, docs and UI text.
#
# Left alone:
#   - lockfiles, LICENSE texts and migrations (sqlx checksums its migration files);
#   - this script, whose word list is the British spellings it looks for;
#   - other projects' names: Apple's isCancelled and NSUserCancelledError, tokio's
#     is_cancelled and cancelled(), and ACP's "cancelled" stop reason;
#   - a line that says `spelling: allow`, for input we accept on purpose.
#
# Usage: scripts/check-spelling.pl   (from the repository root; `make spelling`)
use strict;
use warnings;

my $tail = qr/(?-i:(?![a-z]))/;
my $ise = join '|', qw(
  organi reorgani recogni reali summari prioriti customi normali initiali seriali deseriali
  authori optimi minimi maximi categori standardi synchroni visuali utili apologi emphasi
  finali capitali memori saniti tokeni personali locali speciali generali centrali critici
  materiali characteri stabili randomi anonymi parametri containeri virtuali privati
  regulari sterili sensiti symboli theori familiari formali legali moneti moderni neutrali
  rationali harmoni mobili penali polari publici revitali scrutini styli digiti itemi equali
  energi hospitali internationali globali triviali vapori fantasi democrati modulari canonicali
);
my $british = qr/
  (?<![a-z])(?:re|multi|un|dis|water)?(?:colour|behaviour|favour|honour|labour|neighbour|flavour|harbour|humour|rumour|vapour|armour|endeavour|odour|rigour|vigour|saviour|tumour)(?:s|ed|ing|ful|less|able|ite|ites|ably|er|ers|ist|ists)?$tail
| (?<![a-z])(?:centre|centres|centred|centring|theatre|theatres|fibre|fibres|calibre|spectre|sombre|lustre|meagre|manoeuvres?|(?:kilo|milli|centi)?metres?|litres?)$tail
| (?<![a-z])(?:licence|licences|licenced|licencing|defences?|offences?|pretence)$tail
| (?<![a-z])(?:un|re|dis|de)?(?:$ise)s(?:e|ed|es|er|ers|ing|ation|ations|able)$tail
| (?<![a-z])(?:analys|paralys|catalys)(?:e|ed|er|ers|ing)$tail
| (?<![a-z])(?:travell|cancell|modell|labell|signall|levell|fuell|totall|marshall|tunnell|channell|counsell|diall|panell|quarrell|rivall|funnell|shovell|unravell)(?:ed|ing|er|ers)$tail
| (?<![a-z])(?:grey|greys|greyed|greying|greyish|catalogues?|catalogued|programmes?|judgements?|acknowledgements?|ageing|whilst|amongst|learnt|spelt|artefacts?|sceptic|sceptical|enquiry|enquiries|enquired?|practised|practising|speciality|specialities|cosy|aluminium|cheques?|moulds?|aeroplane|pyjamas|sulphur|focussed|focussing|enrolment|fulfilment|instalments?|skilful|wilful|jewellery|tyres?)$tail
/xi;
my @others = (
  qr/\bis_cancelled\b/, qr/\bcancelled\(\)/, qr/isCancelled/, qr/userCancelled/,
  qr/NSUserCancelledError/, qr/(?<=["'`])cancelled(?=["'`])/,
);
my $skip = qr{(^|/)(pnpm-lock\.yaml|Cargo\.lock|LICENSE[^/]*)$|^scripts/check-spelling\.pl$|^apps/api/src/database/migrations/|^apps/storage/migrations/|\.(png|jpe?g|webp|gif|ico|icns|svg|woff2?|ttf|otf|pdf)$}i;

my @files = grep { !/$skip/ } split /\0/, `git ls-files -z`;
my $found = 0;
for my $file (@files) {
  next unless -f $file && -T $file;
  open my $fh, '<', $file or next;
  while (my $line = <$fh>) {
    next if $line =~ /spelling: allow/;
    $line =~ s/$_/ /g for @others;
    while ($line =~ /($british)/g) {
      print "$file:$.: $1\n";
      $found++;
    }
  }
  close $fh;
}
if ($found) {
  print "\n$found British spelling" . ($found == 1 ? '' : 's') . ". Use American English (color, license, center, summarize, canceled, gray).\n";
  exit 1;
}
print "Spelling: American English throughout.\n";
