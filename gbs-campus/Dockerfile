# =============================================================================
# GBS Campus — Multi-Stage Build auf Basis von Next.js 15 Standalone
# =============================================================================

# --- Stage 1: Abhaengigkeiten ------------------------------------------------
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts
COPY prisma ./prisma
RUN npx prisma generate

# --- Stage 2: Build ----------------------------------------------------------
FROM node:24-alpine AS builder
WORKDIR /app
# Die Pruefskripte rechnen mit Berliner Datumsgrenzen (Sommerzeit, Mitternacht,
# Abendtermine). In UTC blieben sie gruen, ohne etwas zu beweisen — deshalb
# dieselbe Zeitzone wie die Laufzeit-Stufe und der Server.
ENV TZ=Europe/Berlin
# Kennzeichen fuer die Pruefskripte: Hier ist der Build-Kontext gbs-campus/, die
# Standard-Compose-Datei und der Caddy-Block liegen aber im Hauptordner des Repos
# (Muster HR-Portal) und sind im Image nicht vorhanden. Nur mit diesem
# Kennzeichen UND fehlender Datei ueberspringt scripts/pruefe-betrieb.ts diese
# Pruefungen; die CI prueft sie mit vollem Checkout. Gilt nur in dieser Stufe —
# die Laufzeit-Stufe kennt die Variable nicht.
ENV GBS_IMAGE_BUILD=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Ohne gruene Pruefungen kein Image: die DB-freien Prueflaeufe (Sekunden) gaten
# den Build. Ein rotes Skript bricht hier ab, statt erst beim naechsten
# manuellen Lauf aufzufallen.
RUN npm run pruefen
RUN npm run build

# Seed nach JavaScript bundeln. Ohne diesen Schritt liefe im Container
# "node prisma/seed.js" ins Leere und ein frisch aufgesetzter Server haette
# weder Statusmaschine noch Rollen und Rechte.
# --tsconfig ist noetig, damit esbuild den Pfad-Alias "@/..." aus tsconfig.json
# aufloest — der Seed zieht die Einstellungs-Definitionen aus src/lib.
RUN npx --yes esbuild@0.24 prisma/seed.ts \
      --bundle --platform=node --target=node24 --format=cjs \
      --tsconfig=tsconfig.json \
      --external:@prisma/client \
      --outfile=prisma/compiled/seed.js \
 && test -f prisma/compiled/seed.js

# Worker (Erinnerungslauf + Aufraeumlauf) genauso nach JavaScript bundeln — der
# eigene docker-compose-Dienst `worker` startet ihn mit "node worker.js".
RUN npx --yes esbuild@0.24 scripts/worker.ts \
      --bundle --platform=node --target=node24 --format=cjs \
      --tsconfig=tsconfig.json \
      --external:@prisma/client \
      --outfile=prisma/compiled/worker.js \
 && test -f prisma/compiled/worker.js

# Einrichtung des rechtebeschraenkten Anwendungs-Datenbanknutzers (gbs_app),
# vom Entrypoint nach der Migration aufgerufen. Gleiches Bundle-Verfahren.
RUN npx --yes esbuild@0.24 prisma/setup-app-nutzer.ts \
      --bundle --platform=node --target=node24 --format=cjs \
      --tsconfig=tsconfig.json \
      --external:@prisma/client \
      --outfile=prisma/compiled/setup-app-nutzer.js \
 && test -f prisma/compiled/setup-app-nutzer.js

# Erstes Admin-Konto ohne Mail (11_SPEC-Mailversand-Einstellungen.md, 5.5):
# "sudo docker exec -it gbs-app node admin-anlegen.js". Gleiches Bundle-Verfahren.
RUN npx --yes esbuild@0.24 scripts/admin-anlegen.ts \
      --bundle --platform=node --target=node24 --format=cjs \
      --tsconfig=tsconfig.json \
      --external:@prisma/client \
      --outfile=prisma/compiled/admin-anlegen.js \
 && test -f prisma/compiled/admin-anlegen.js

# --- Stage 3: Laufzeit -------------------------------------------------------
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV TZ=Europe/Berlin

RUN apk add --no-cache curl tzdata
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Prisma: Schema und Migrationen fuer db:deploy, generierter Client fuer die Laufzeit
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/prisma/compiled/seed.js ./prisma/seed.js
COPY --from=builder --chown=nextjs:nodejs /app/prisma/compiled/worker.js ./worker.js
COPY --from=builder --chown=nextjs:nodejs /app/prisma/compiled/setup-app-nutzer.js ./prisma/setup-app-nutzer.js
COPY --from=builder --chown=nextjs:nodejs /app/prisma/compiled/admin-anlegen.js ./admin-anlegen.js
COPY --from=deps --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=deps --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma

# Prisma-CLI fuer "migrate deploy" im Entrypoint. Global installiert, weil beim
# Kopieren aus der deps-Stage die Symlinks in node_modules/.bin fehlen.
# Die Version muss exakt der aus package-lock.json entsprechen — sonst weicht
# die Migrations-Engine vom generierten Client ab. Deshalb (wie im HR-Portal)
# direkt aus dem Lockfile gelesen statt als feste Nummer gepflegt.
COPY package-lock.json ./lock-fuer-prisma.json
RUN PRISMA_VERSION="$(node -p "require('./lock-fuer-prisma.json').packages['node_modules/prisma'].version")" \
 && echo "Prisma CLI: $PRISMA_VERSION (muss zum generierten Client passen)" \
 && npm install -g "prisma@$PRISMA_VERSION" \
 && rm lock-fuer-prisma.json

COPY --chown=nextjs:nodejs docker/entrypoint.sh ./
RUN sed -i 's/\r$//' entrypoint.sh && chmod +x entrypoint.sh

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

ENTRYPOINT ["./entrypoint.sh"]
