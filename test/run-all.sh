#!/bin/bash
# Koerer hele suiten og gemmer FULD udskrift pr. proeve.
# Findes fordi jeg 18/9 kun printede sidste linje, saa en dumpet koersel
# efterlod "DUMPET: 2 tjek" og ingen oplysning om hvilke to. Beviset skal
# overleve koerslen, ellers er en flaksende proeve ikke til at undersoege.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Foerste trin: den sendte hjaelper skal baade findes og kunne starte. `version`
# roerer ikke skaermen; en eksekverbar, men defekt binaer er heller ikke bygget.
# 60 s, not 5: on a busy Mac a ready helper took longer than 5 s to start, and 36
# tests were skipped as "ikke bygget" (23/12-2026). A broken helper still answers at once.
HJAELPER_KLAR=0
HJAELPER="$ROOT/mcp-server/vendor/cmcp-helper"
if [ -f "$HJAELPER" ] && [ -x "$HJAELPER" ] && node -e '
  const { spawnSync } = require("node:child_process");
  const r = spawnSync(process.argv[1], ["version"], { timeout: 60000, stdio: "ignore" });
  process.exit(r.error || r.signal || r.status !== 0 ? 1 : 0);
' "$HJAELPER"; then
  HJAELPER_KLAR=1
fi
# Ikonproever kraever statusikonets binaer; nogle kraever ogsaa hjaelperen.
IKON_KLAR=0
[ -x "$ROOT/mcp-server/vendor/ComputerMCPStatus.app/Contents/MacOS/cmcp-status" ] && IKON_KLAR=1
LOG="${TMPDIR:-/tmp}/cmcp-suite-$(date +%H%M%S).log"
# ⛔ 11/10 (diskchatten): suiten efterlod hver proeves cmcp-*-mapper i $TMPDIR - 8.041 mapper,
#    og Mac'en gik ned 11/10 11.03, fordi disken var for fuld til dvalebilledet. Nu koerer hele
#    suiten i sin EGEN korte mappe, som fjernes til sidst - ogsaa naar en proeve dumper, eller
#    koerslen afbrydes. Loggen ovenfor ligger uden for og bliver staaende: den er beviset.
#    Kort sti med vilje: menulinje-ikonets sokkel maa hoejst vaere 104 tegn.
SUITE_TMP="$(mktemp -d -p "${TMPDIR:-/tmp}" s.XXXXXX)" || exit 1
# Egen procesgruppe pr. proeve/bygning: ogsaa boerneboern stoppes ved afbrydelse.
set -m
RUN_PID=
stop_gruppe() {
  if [ -n "$RUN_PID" ]; then
    kill -TERM -- "-$RUN_PID" 2>/dev/null || true
    local i
    for i in {1..10}; do
      kill -0 -- "-$RUN_PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$RUN_PID" 2>/dev/null || true
    wait "$RUN_PID" 2>/dev/null || true
    RUN_PID=
  fi
}
trap 'stop_gruppe; rm -rf "$SUITE_TMP"' EXIT
trap 'exit 130' INT TERM HUP
export TMPDIR="$SUITE_TMP/"
# 7/10 (punkt F): ingen proeve maa ramme menneskets rigtige tilstandsmappe - heller
# ikke en der glemmer at saette sin egen. Hver fil kan stadig saette en mere lokal.
export CMCP_STATE_DIR="${CMCP_STATE_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/cmcp-suite-tilstand-XXXXXX")}"
# ⛔ FUNDET AF RAADGIVEREN 19/9, og det er et brud paa produktets eget loefte.
#    `failclosed.mjs` og `server-e2e.mjs` satte ingen egen state-mappe, saa de
#    skrev i MENNESKETS rigtige revisionslog. MAALT i
#    ~/.local/state/computer-mcp/audit.jsonl: 539 poster i ask/allow som ingen
#    af hans agenter har bedt om - 116 afviste Terminal-aktiveringer, 61 klik i
#    (5,5), 95 tastetryk. Loggen skal kunne besvare "hvad gjorde agenten paa min
#    maskine". Den kan den ikke, naar proeverne skriver i den.
#
#    Hele suiten skriver nu i sin egen mappe. De eksisterende linjer er
#    menneskets data og roeres ikke.
export CMCP_STATE_DIR="${CMCP_STATE_DIR:-${TMPDIR:-/tmp}/cmcp-suite-state-$$}"
# ⛔ 22/9: hver server starter menulinje-ikonet. Uden denne linje ville hver
#    proeve der starter en server, saette et ikon i menneskets menulinje.
export CMCP_STATUS_IKON=0
# Hintet skriver i menneskets config-mappe. Suiten slaar det fra; stjerne.mjs
# taender det selv i en midlertidig HOME.
export COMPUTER_MCP_NO_HINTS=1
rc=0
HJAELPER_SPRUNGET=()
IKON_SPRUNGET=()
SKAERM_UMAALT=()
PROEVE_NAVNE=()
PROEVE_KOMMANDOER=()
i_gruppe() {
  ( cd "$ROOT" && "$@" ) &
  RUN_PID=$!
  wait "$RUN_PID"
  local r=$?
  stop_gruppe
  return "$r"
}
run() {
  local navn="$1" kommando="$2" krav sprunget=0
  local fil="${2##*test/}"
  shift 2
  for krav in "$@"; do
    if [ "$krav" = helper ] && [ "$HJAELPER_KLAR" -eq 0 ]; then
      HJAELPER_SPRUNGET+=("$fil"); sprunget=1
    elif [ "$krav" = ikon ] && [ "$IKON_KLAR" -eq 0 ]; then
      IKON_SPRUNGET+=("$fil"); sprunget=1
    fi
  done
  if [ "$sprunget" -eq 1 ]; then
    [ "$rc" -eq 0 ] && rc=2
    return
  fi
  PROEVE_NAVNE+=("$navn")
  PROEVE_KOMMANDOER+=("$kommando")
}
koer() {
  echo "===== $1 =====" >> "$LOG"
  # R4 (review): proevens EGET output vurderes - `tail -40` af den samlede log kunne genbruge en tidligere proeves spring.
  local ud; ud=$(mktemp "${TMPDIR:-/tmp}/cmcp-run-XXXXXX")
  i_gruppe bash -c "$2" > "$ud" 2>&1
  local r=$?
  cat "$ud" >> "$LOG"
  # 23/12: exit 75 MED en UMÅLT-linje = proeven kunne ikke maale (laast skaerm, ikke-universel hjaelper). Ikke groen, ikke
  # roed: den taelles for sig og giver exit 2, ligesom sproevne helperproever. 75 uden linjen er en dumpet proeve.
  local umaalt=0
  [ $r -eq 75 ] && grep -q '^UMÅLT' "$ud" && umaalt=1
  if [ "$umaalt" -eq 1 ]; then
    SKAERM_UMAALT+=("$1")
    [ "$rc" -eq 0 ] && rc=2
  elif [ $r -ne 0 ]; then
    rc=1
  fi
  # Proevens egne delmaalinger vises, men aendrer ikke loeberens exitstatus.
  local udfald="BESTAAET"
  [ $r -ne 0 ] && udfald="DUMPET (exit $r)"
  [ "$umaalt" -eq 1 ] && udfald="UMÅLT ($(grep -m1 '^UMÅLT' "$ud" | cut -c1-90))"
  if [ $r -eq 0 ] && grep -Eq '^(SPRUNGET OVER|SPR\.|UMAALT|UMÅLT)' "$ud"; then
    udfald="BESTAAET (se proevens UMAALT)"
  fi
  rm -f "$ud"
  printf "%-22s %s\n" "$1" "$udfald"
}
# ⛔ MAALT 19/9: to af suiterne viser i alt OTTE aegte macOS-dialoger pr.
#    koersel. De er der med vilje - en dialog der ikke kan ses, beviser intet
#    om at en ubesvaret dialog bliver til et afslag, og det er produktets
#    vigtigste egenskab. Men jeg koerte suiten omkring ti gange paa en dag, og
#    Ejeren fik dermed ~80 afbrydelser paa en maskine hvor hele loeftet er at
#    produktet IKKE tager skaermen. Han spurgte to gange hvad de hvide bokse var.
#
#    CMCP_QUIET=1 springer de to suiter over - og de rapporteres som SPRUNGET
#    OVER, aldrig som bestaaet. Et flag der fjernede stoejen ved at lade som om
#    noget var maalt, ville vaere vaerre end stoejen.
#
#    Grov frem for fin med vilje: et halv-guardet dialog-tjek er et hul man
#    ikke ser. En hel suite der siger "jeg koerte ikke" er aerlig.
# 22/12-2026 (SR2b): CMCP_SUITE_ATTRAP=1 saettes kun af test/run-all-helper.mjs, hvor node og python3 er attrapper. Saa maa
# udskriften ikke love aegte dialoger. CMCP_DIALOGS=1 vinder altid: er den sat, advares der.
if [ "${CMCP_DIALOGS:-}" != "1" ] && [ "${CMCP_SUITE_ATTRAP:-}" = "1" ]; then
  echo "Loeberens egen proeve: alle proever er attrapper, ingen dialoger vises."
elif [ "${CMCP_DIALOGS:-}" != "1" ]; then
  echo "Samtykke-porten proeves gennem en attrap: ingen bokse, og proeverne koerer hver gang."
  echo "  Det ene der ikke maales her: at osascript selv giver op efter N sekunder (OS-kontrakten)."
else
  echo "CMCP_DIALOGS=1: denne koersel maaler OS-kontrakten mod det RIGTIGE osascript."
  echo "  Den viser aegte dialoger. Koer den kun naar mennesket har sagt ja."
fi
echo

# ⛔ MAALT 19/9: den medsendte binaer var 4 minutter aeldre end kilden, og en
#    mutation af sloeringen stod derfor GROEN. `swift build -c release` skriver
#    til .build/release (kun arm64); den universale binaer bor i
#    .build/apple/Products/Release og bliver KUN opdateret af en build med
#    --arch arm64 --arch x86_64. Jeg kopierede den forkerte - og maalte intet.
#    En proeve mod en forældet binaer er ikke en svag proeve; den er et instrument
#    der svarer paa et andet spoergsmaal end det stillede.
if [ "$HJAELPER_KLAR" -eq 1 ]; then
NYESTE_KILDE=$(find "$ROOT/helper/Sources" -name '*.swift' -newer "$ROOT/mcp-server/vendor/cmcp-helper" 2>/dev/null | head -5)
# ⛔ MAALT 24/9: vagten tjekkede KUN vendor/. Men proeverne kan falde tilbage
#    paa bygge-mappens binaer, og `stille-vej.mjs` brugte den som FOERSTE valg -
#    sidst skrevet kl. 23:02 aftenen foer, mens alle dagens rettelser laa i
#    vendor/. Proeven maalte gaarsdagens kode, og intet her sagde fra.
#    En vagt der kun ser den ene af to binaerer, vogter halvdelen.
if [ -z "$NYESTE_KILDE" ] && [ -f "$ROOT/helper/.build/release/cmcp-helper" ]; then
  NYESTE_KILDE=$(find "$ROOT/helper/Sources" -name '*.swift' -newer "$ROOT/helper/.build/release/cmcp-helper" 2>/dev/null | head -5)
  [ -n "$NYESTE_KILDE" ] && NYESTE_KILDE="$NYESTE_KILDE
   (det er BYGGE-MAPPENS binaer der er gammel: helper/.build/release/cmcp-helper)"
fi
if [ -n "$NYESTE_KILDE" ]; then
  echo "⛔ STOP: den medsendte binaer er AELDRE end kilden. Disse filer er nyere:"
  echo "$NYESTE_KILDE" | sed 's|^|   |'
  echo "   Alt herunder ville maale den GAMLE binaer. Byg og kopier foerst:"
  echo "   cd helper && swift build -c release --arch arm64 --arch x86_64"
  echo "   cp helper/.build/apple/Products/Release/cmcp-helper mcp-server/vendor/cmcp-helper"
  echo "   cp helper/.build/apple/Products/Release/cmcp-helper helper/.build/release/cmcp-helper"
  exit 1
fi

# Attrapperne er Swift og bygges kun naar kilden er nyere end binaeren.
# Uden dem springer paastand 3 og 10 over - altsaa produktets foerste loefte.
i_gruppe bash "$ROOT/scripts/byg-fixtures.sh" || { echo "⚠ kunne ikke bygge attrapperne - paastand 3 og 10 springer over"; rc=1; }
fi

# `helper` markerer baade direkte kald og proever med levende delmaalinger.
# Uden binaeren springes hele den navngivne proeve over; attrap-/kildeproever
# uden dette krav koerer videre. Listen bevises i run-all-helper.mjs.
run "loebers helpervagt" "node test/run-all-helper.mjs"
run "sloering (enhed)"   "python3 test/redaction-unit.py" helper
run "MCP-protokol (e2e)" "node test/server-e2e.mjs" helper
# claims indeholder ogsaa maalinger mod den rigtige hjaelper.
run "paastande"          "node test/claims.mjs" helper
# ⛔ 19/9: her stod at proeven blev SPRUNGET OVER uden CMCP_DIALOGS=1. Den
#    daekker produktets vigtigste egenskab - en ubesvaret dialog er et afslag -
#    og den var dermed ubevist i naesten hver koersel. Nu gaar spoergsmaalet
#    gennem en attrap, saa den koerer HVER gang og viser ingenting.
run "fejl-lukket"        "node test/failclosed.mjs"
run "svar senere"       "node test/svar-senere.mjs"
run "afbrydelse"        "node test/afbrydelse.mjs"
run "vent paa mennesket" "node test/vent-paa-mennesket.mjs"
run "stop alle"          "node test/stop-alle.mjs"
run "sikker frigivelse"  "node test/sikker-frigivelse.mjs" helper
run "laas fejler lukket" "node test/laas-fejler-lukket.mjs"
run "doeren"             "node test/doer.mjs"
run "menu-genvej"        "node test/menu-genvej.mjs"
run "knap-ord"           "node test/knap-ord.mjs"
run "farlige ord"        "node test/farlige-ord.mjs"
run "budget-graense"     "node test/budget-graense.mjs"
run "app-lister"         "node test/app-lister.mjs"
run "versionstekster"    "node test/sync-tal-versioner.mjs"
run "readonly foerst"    "node test/readonly-foerst.mjs"
run "skaermlaas"         "node test/skaerm-laas-proeve.mjs"
run "tilstand tastefejl" "node test/tilstand-tastefejl.mjs"
run "tilstede"          "node test/tilstede.mjs"
run "pakkens filer"     "node test/pakke-filer.mjs"
run "udgivelsens fejlveje" "node test/release-fejlmatrix.mjs" helper ikon
run "efter udgivelsen"   "node test/efter-udgivelsen.mjs"
run "claude code-plugin" "node test/plugin-manifest.mjs"
run "tilstand isoleret"  "node test/tilstand-isoleret.mjs"
run "faste opslag"      "node test/attrap-faste-opslag.mjs" helper
run "readme-log"        "node test/readme-log.mjs"
run "stjerne-hint"       "node test/stjerne.mjs"
run "forrest-log"        "node test/forrest-log-kalibrering.mjs"
# 22/12: sidernes proever (docs/). Kraever ingen rettigheder, ingen skaerm, intet net; hver tager under to sekunder.
run "bidrag-flader"         "node test/bidrag-flader.mjs"
run "sidernes soegemaskine A" "node test/side-seo-a.mjs"
run "sidernes soegemaskine B" "node test/side-seo-b.mjs"
run "sidernes soegemaskine C" "node test/side-seo-c.mjs"
run "sidernes soegemaskine D" "node test/side-seo-d.mjs"
run "sidernes soegemaskine E" "node test/side-seo-e.mjs"
run "brandnavne"            "node test/brand-navne.mjs"
run "sidernes design"       "node test/side-design.mjs"
run "undersider A"          "node test/side-undersider-a.mjs"
run "undersider B"          "node test/side-undersider-b.mjs"
run "undersider C"          "node test/side-undersider-c.mjs"
run "undersider D"          "node test/side-undersider-d.mjs"
run "installsider"          "node test/side-installsider.mjs"
run "sammenligninger"       "node test/side-sammenligning.mjs"
run "fjern-server-siden"    "node test/side-fjern-server.mjs"
run "alle sider kan naas"   "node test/side-alle-naas.mjs"
run "remote-sidens tekster"   "node test/side-remote.mjs"
run "tilladelsen paa macOS 27.3" "node test/side-macos-27-3.mjs"
run "paastande paa siderne" "node test/claims-sider.mjs"
run "paastand 15 og 49 kan blive roede" "node test/claims-mutanter.mjs"
run "andres tal i fred"     "node test/sync-tal-andres-tal.mjs"

run "fejlbeskeder"       "node test/errors.mjs" helper
run "flere agenter"      "node test/concurrent.mjs"
run "revisionskaeden"    "node test/audit-chain.mjs"
run "den stille vej"    "CMCP_KRAEV_STILLE=1 node test/stille-vej.mjs" helper
run "vaelgeren"         "node test/vaelger.mjs" helper
run "skriv ankommer"     "node test/skriv-ankommer.mjs" helper
run "baggrund mus"       "node test/baggrund-mus.mjs" helper
run "billede placering"  "node test/billede-placering.mjs" helper
run "web bagved"        "node test/web-bagved.mjs" helper
# ⛔ 5/11: Chrome-sider ses og deres kodefelter svaertes (Chromes egen kontakt). Adfaerd mod en rigtig Chrome,
#    fordi 8b-8e (tekst i kilden) lod 7 af 8 mutationer staa groenne. Siger selv UMAALT uden Chrome eller med laast skaerm.
run "chrome-sider"      "node test/chrome-side-live.mjs" helper
run "chrome dyb side"   "node test/chrome-dyb-side-live.mjs" helper
run "chrome via server" "node test/chrome-mcp-live.mjs" helper
run "chrome popup"      "node test/chrome-popup-live.mjs" helper
run "chrome vault"      "node test/chrome-vault-live.mjs" helper
run "chrome tom side"   "node test/chrome-tom-side-live.mjs" helper
run "vault-adresser"    "node test/vault-adresse.mjs" helper
run "chrome smaa vinduer" "node test/chrome-lille-popup-live.mjs" helper
run "sloeringens grund" "node test/redaction-note.mjs"
run "inspect JSON"      "node test/inspect-json.mjs"
run "menuvagt"           "node test/menu-vagt.mjs" helper
run "genaabn"           "node test/genaabn.mjs" helper
run "laeringsfilen"     "node test/laering.mjs"
run "giv tilbage"       "node test/giv-tilbage.mjs" helper
run "brugsscenarierne"  "node test/brugsscenarier.mjs" helper
run "baggrund+stille"    "node test/baggrund-stille.mjs" helper
run "sessions-porten"   "node test/sessionsport.mjs"
run "e2e-forloeb"       "node test/e2e-forloeb.mjs" helper
run "koe via HTTP"      "node test/remote-koe-http.mjs"
run "spoergsmaalene"    "node test/remote-questions.mjs"
run "spoergsmaal HTTP" "node test/remote-questions-http.mjs"
run "naeste i svaret"  "node test/remote-next-in-reply.mjs"
run "beslutninger HTTP" "node test/remote-decisions-http.mjs"
# ⛔ 29/11: ChatGPT og Grok Bot blev koblet fra, foerste gang et fornyelses-token kom to gange (0.5.5, LISTE punkt 25).
run "fornyelse to gange" "node test/remote-oauth-refresh.mjs"
# ⛔ 23/12: en fornyelse i samme oejeblik som STOP skrev login-filerne igen - gamle logins virkede, naar Remote blev taendt igen.
run "STOP sletter logins" "node test/remote-stop-logins.mjs"
# ⛔ 23/12: en langsom disk lod push-vagten se et aabent panel som lukket, og godkendte skub blev afvist.
run "panelets livstegn"    "node test/v051-livstegn.mjs"
# ⛔ 3/12: gatewayen doede af «setTypeOfService EINVAL» i Nodes egen fetch (undici#5547) - og alle forbindelser med den.
run "tos-vaernet"        "node test/remote-tos-vaern.mjs"
run "bro-start ved frist" "node test/remote-bridge-start-deadline.mjs"
run "bro-indeks"        "node test/remote-bridge-indeks.mjs"
# ⛔ 8/12 (R2 F3): et kald, der ventede paa Claude Codes liste, aabnede et vindue eller startede et job efter STOP, Remote fra eller Terminal fra.
run "stop under ventende kald" "node test/remote-stop-ventende-kald.mjs"
# ⛔ 8/12 (R1 F3): postbuddets runde stoppede en chat, der havde faaet arbejde, mens runden ventede paa sin liste.
run "postbud genkontrol"  "node test/remote-postbud-genkontrol.mjs"
# ⛔ 8/12 (R1 F1): en laast koe fik konstruktoren til at kaste - gatewayen startede ikke, og en Stop-hook tabte chattens tur.
run "laast koe ved STOP"  "node test/remote-bridge-laast-stop.mjs"
# ⛔ 8/12 (R1 F1, gatewayens halvdel): en laast koe ved start fik serve() til at afvise - gatewayen startede ikke. Nu proever hvert tik igen.
run "laast koe ved start" "node test/remote-gateway-laast-stop.mjs"
# ⛔ 24/12 (K58): en config.json med en stavefejl gav stille standarderne - hele hjemmemappen, intet terminal-loft, to agentkoersler.
#    Oversaetter panelet med swiftc (W1-W4, intet vindue).
run "ulaeselig config"    "node test/remote-config-ulaeselig.mjs"
# ⛔ 8/12 (R2 F1): en platforms Terminal-adgang overlevede dens forbindelse - godkendt igen arvede den den gamle Terminal-tid uden Touch ID.
run "terminal slutter med adgangen" "node test/remote-terminal-adgang-slut.mjs"
# ⛔ 9/12 (R8 KAN 3): en forbindelse der loeb ud, beholdt sin Terminal-adgang til naeste token - gatewayen fejede aldrig selv.
run "terminal slutter naar forbindelsen loeber ud" "node test/remote-terminal-udloeb-timer.mjs"
# ⛔ 6/12: Remote sagde til Grok Bot, at kun ChatGPT og Claude maa sende - afsenderproeven stod kun i staging-koerslen, ikke her.
run "afsender og stemme" "node test/remote-afsender.mjs"
# ⛔ 21/12 (optimeringen, review a, spor P): rene Node-proever mod monitor, state og gateway - ingen hjaelper, intet ikon, ingen Swift.
#    D11 aktivitetsloeftet (rotation til .1, aldrig .2) og S1: en HOEJ alarm i .1 gaar ikke tabt, naar loggen roterer.
run "aktivitetsloeft"     "node test/aktivitet-loft.mjs"
run "audit: taeller og clientId" "node test/audit-taeller.mjs"
run "rotation uden tab"   "node test/aktivitet-rotation.mjs"
#    R21: en ukvitteret HOEJ alarm bliver i listen paa 50. D18: nyt punkt i koeen gaar kun til den senest forbundne ChatGPT-samtale.
#    D19: koen gaar selv videre (bridge_next), og INSTRUCTIONS siger det.
run "hoej alarm bevares"  "node test/remote-hoej-bevares.mjs"
run "events til den seneste" "node test/remote-events-senest.mjs"
run "koen gaar videre"    "node test/remote-koe-fortsaet.mjs"
run "statusikonet"      "node test/status-ikon.mjs" ikon
run "godkend fra ikonet" "node test/ikon-godkend.mjs"
run "samtidige agenter"  "node test/samtidige-agenter.mjs" helper
run "foraeldre-vagten"   "node test/vagt.mjs"
# ⛔ DEN ENESTE proeve der saetter CMCP_BACKGROUND=0 - «maa tage skaermen».
#    Den maaler de larmende veje paa vores EGEN attrap, og den har en selv-vagt
#    der afviser at koere hvis et skrivende kald mangler `app`, eller hvis et af
#    de fem der ikke kan rettes mod et program sniger sig ind. Vagten er
#    mutationsbevist begge veje (blind form -> roed, brudt anker -> roed).
run "larmende veje"      "node test/larmende-veje.mjs" helper
# ⛔ Den foerste besked en fremmed nogensinde ser. `missing-accessibility` var
#    naevnt to steder i repoet - hjaelperen der rejser den, serveren der
#    oversaetter den - og INGEN proeve roerte dem. Tilladelserne kan ikke
#    fjernes paa menneskets maskine, saa hjaelperen erstattes af en attrap der
#    svarer praecis den fejlkode macOS ville give.
run "tilladelser"        "node test/tilladelser.mjs"
# ⛔ Adgangskode-managere holdes ude af selve optagelsen - bevist uden ét
#    billede. Proeven spoerger binaeren foerst, og hvert kald baerer --plan:
#    samme dag optog en aeldre binaer skaermen fordi den ignorerede flaget.
run "optagelse udelukker" "node test/optagelse-udelukker.mjs" helper
# ⛔ B1 (kritisk): en vaerdi fra modellen blev til et flag der slog sloeringen fra.
run "argumenter"         "node test/argumenter.mjs" helper
# ⛔ Pakken npm ville udgive, kunne ikke starte - vagt.js manglede paa files-listen.
#    Suiten koerer fra repoet, hvor filen findes; kun en udpakket pakke kan se det.
run "pakken starter"     "node test/pakken-starter.mjs"
# ⛔ B5: samtykket viste ikke HVAD der godkendes - «read the path above» uden en sti.
run "samtykke-tekst"     "node test/samtykke-tekst.mjs"
# ⛔ 29/9: Touch ID-arket klippede handlingen ved 80 tegn, tavst - et ja til noget ulaest.
run "hele teksten i menuen" "node test/ombryd.mjs"
run "lyd pr. spoergsmaal" "node test/ikon-lyd.mjs"
# ⛔ 9/10: boksen stod paa den anden skaerm og sagde kun «Needs you» - et spoergsmaal udloeb.
run "boksen i hjoernet"   "node test/ikon-boks.mjs" ikon
# ⛔ R17 (9/10): porten og hjaelperen fortolkede navnet hver for sig - nu faar leveringen portens id.
run "bundet maal"        "node test/bundet-maal.mjs"
# ⛔ 9/10: «\u200eWhatsApp» - app "WhatsApp" blev «ukendt maal» og afvist.
run "usynlige navne"     "node test/usynlige-navne.mjs" helper
# ⛔ 29/9: goer-selv, skaerm-laanet og den fulde tekst var kun kompileret i ikonet, aldrig koert.
run "ikonets menu"       "node test/ikon-menu.mjs" ikon
# ⛔ 29/9: Send i WhatsApp gik igennem i allow uden at nogen blev spurgt.
run "sende-porten"       "node test/sende-port.mjs"
# ⛔ C1 (8/12): fil-panelet er sin egen proces - svaret siger ruten, to paneler afvises, Return til panelet spoerger.
run "fil-panelet"        "node test/fil-panel.mjs"
# ⛔ C4 (7/12): window=<tekst> soeger kun i vinduer med teksten i titlen (find, wait_for, set_value, press) - portens opslag og trykket
#    soeger samme vindue. Oversaetter Vindue.swift med swiftc (A1-A7).
run "vindue-filter"      "node test/vindue-filter.mjs"
# ⛔ 23/12: peger et program kun paa sig selv (AXApplication), ved vi ikke, om fokus staar i et kodeordsfelt - type og key svarer
#    focus-unknown. Oversaetter Skrivevagt.swift med swiftc.
run "fokus paa programmet" "node test/fokus-program.mjs"
# ⛔ 23/12: computer_menu «Edit > Paste» satte udklipsholderen ind i et kodeordsfelt uden at spoerge. Oversaetter Skrivevagt.swift med swiftc.
run "indsaet fra menuen" "node test/menu-indsaet.mjs"
# ⛔ 21/12 (optimeringen, D12-D15, D17): menu og panel oversaettes med swiftc (-typecheck og smaa harnesses i TMPDIR, som ombryd.mjs og
#    vindue-filter.mjs) - de kraever hverken den byggede hjaelper eller statusikonets binaer, saa ingen gate. Intet ikon eller panel startes.
#    status-menu, remote-panel-alle-kald og remote-panel-stjernekort afviser et TMPDIR under /tmp (exit 2, «not a private work folder»).
run "statusmenuen"        "node test/status-menu.mjs"
run "panel: alle kald"    "node test/remote-panel-alle-kald.mjs"
run "panel: hjaelp"       "node test/remote-panel-hjaelp.mjs"
run "panel: stjernekortet" "node test/remote-panel-stjernekort.mjs"
run "panel: velkomst"     "node test/remote-panel-velkomst.mjs"
run "panel: byg af hjaelperen" "node test/remote-panel-build-helper.mjs"
# ⛔ 29/9: forgrund kun via env-var + genstart, pr. server - nu laaner mennesket skaermen ud i ikonet.
run "skaerm-laanet"      "node test/skaerm-laan.mjs"
# ⛔ 29/9: porten lignede et faengsel; osascript/browser i allow gik udenom, usagt.
run "omvejene"           "node test/omveje.mjs" helper
# ⛔ 30/9: stopper den RIGTIGE hjaelper et paste ved laanets slut? Kun paa en fremmed maskine.
run "paste stopper"       "node test/paste-stop.mjs" helper
run "launch lukket"      "node test/launch-lukket.mjs" helper
run "launch uskjult"      "node test/launch-uskjult.mjs"
run "log der ikke kan skrives" "node test/log-fejl.mjs"
run "klik rammer ejeren"  "node test/klik-ejer.mjs"
run "input rammer maalet"  "node test/input-maal.mjs"
run "skaermoptagelse"      "node test/optagelse.mjs" helper

# Samlet besked FOER den foerste proeve, ogsaa hvis en senere proeve haenger.
if [ "${#HJAELPER_SPRUNGET[@]}" -gt 0 ]; then
  echo "UMÅLT: hjælperen er ikke bygget, ${#HJAELPER_SPRUNGET[@]} prøver sprunget over: ${HJAELPER_SPRUNGET[*]}" | tee -a "$LOG"
fi
if [ "${#IKON_SPRUNGET[@]}" -gt 0 ]; then
  echo "UMÅLT: statusikonet er ikke bygget, ${#IKON_SPRUNGET[@]} prøver sprunget over: ${IKON_SPRUNGET[*]}" | tee -a "$LOG"
fi
for ((i=0; i<${#PROEVE_NAVNE[@]}; i++)); do
  koer "${PROEVE_NAVNE[$i]}" "${PROEVE_KOMMANDOER[$i]}"
done
# ⛔ 19/9: ejeren bad tre gange om at de hvide bokse stopper. Maalt samme aften:
#    hver eneste boks han havde set kom fra en kommando JEG skrev - otte fra en
#    suite-koersel, to fra en maaling. Ingen planlagte job, ingen baggrunds-
#    proces, intet fra produktet selv. Problemet var ikke at dialogerne fandtes;
#    det var at jeg kunne tilkalde dem uden at taenke.
#
#    Kvitteringen loeser det: en groen dialog-koersel skriver HVILKEN kode den
#    beviste. release.sh accepterer den, hvis koden ikke har flyttet sig siden.
#    Dialogerne koeres dermed EN gang pr. aendring af samtykke-porten - ikke en
#    gang pr. udgivelsesforsoeg.
KVIT="$ROOT/.dialog-kvittering"
# ⛔ TO GANGE RETTET, og anden gang var fordi produktet flyttede sig under den.
#
#    Foerst var listen for KORT: den daekkede ikke `tools.js`, hvor hvert
#    vaerktoejs niveau bor - saa en tier-aendring kunne slaa porten fra uden at
#    ugyldiggoere kvitteringen. Vagten bestod sin egen omgaaelse.
#
#    Saa blev den for BRED. Da samtykke-porten fik en attrap, blev ALT vores
#    eget bevist ved hver koersel uden et vindue. Tilbage staar praecis ét
#    faktum der kraever en aegte dialog: at macOS selv giver op efter
#    `giving up after N`. Kun to filer kan aendre DET - `policy.js`, som bygger
#    kommandoen og tolker svaret, og `failclosed.mjs`, som maaler det.
#
#    Med den brede liste ugyldiggjorde enhver rettelse i en proevefil
#    kvitteringen og kraevede en ny boks paa menneskets skaerm. En vagt der
#    koster en afbrydelse hver gang man retter en test, bliver slaaet fra.
PORT_FILER="mcp-server/policy.js test/failclosed.mjs"
port_fingeraftryk() { ( cd "$ROOT" && cat $PORT_FILER 2>/dev/null | shasum -a 256 | cut -c1-16 ); }
# 22/12-2026 (SR2b): loeberens egen proeve skriver i en FIL FOR SIG, som scripts/release.sh aldrig laeser - en attrap-koersel
# kan altsaa ikke bevise samtykke-porten.
[ "${CMCP_SUITE_ATTRAP:-}" = "1" ] && KVIT="$ROOT/.dialog-kvittering-attrap"
if { [ "${CMCP_DIALOGS:-}" = "1" ] || [ "${CMCP_SUITE_ATTRAP:-}" = "1" ]; } && [ $rc -eq 0 ]; then
  printf '%s %s\n' "$(port_fingeraftryk)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$KVIT"
  if [ "${CMCP_SUITE_ATTRAP:-}" = "1" ]; then
    echo "attrap-kvittering skrevet: den beviser intet om samtykke-porten."
  else
    echo "kvittering skrevet: samtykke-porten er bevist for denne udgave af koden."
  fi
fi
[ "${#SKAERM_UMAALT[@]}" -gt 0 ] && echo "UMÅLT: ${#SKAERM_UMAALT[@]} prøver kunne ikke måle og er ikke beståede: $(IFS=,; echo "${SKAERM_UMAALT[*]}")"
echo "fuld udskrift: $LOG"
# Det maa ikke kunne glemmes at halvdelen af samtykke-daekningen ikke koerte.
[ "${CMCP_DIALOGS:-}" != "1" ] && echo "⚠ OS-kontrakten (osascript giver selv op) er ikke maalt i denne koersel."
# ⛔ 24/9: skaerm-vejene springes over paa ejerens maskine («maal aldrig paa min
#    skaerm»). En groen suite maa ikke kunne laeses som at de er bevist.
SPRUNGET=$(grep -hoE "^SPRUNGET OVER: [0-9]+" "$LOG" | awk '{s+=$3} END{print s+0}')
[ "$SPRUNGET" -gt 0 ] && echo "⚠ $SPRUNGET tjek er UMAALT i denne koersel (sprunget over, se SPR.-linjerne i udskriften) - de er ikke bestaaet."
[ $rc -eq 1 ] && { echo "--- dumpede linjer ---"; grep -E "^DUMP|^FEJL" "$LOG"; }
# 0 = alle planlagte proever bestod, 1 = fejl, 2 = loeberens helper-/ikontjek sprang proever over, eller en proeve var UMÅLT (75).
exit $rc
