# Bun: testes rodam na construcao da imagem.
FROM oven/bun:1
WORKDIR /srv
COPY . .
RUN bun test
ENV PORTA=8080 DADOS_CAMINHO=/dados/itens.json
EXPOSE 8080
CMD ["bun", "run", "server.ts"]
