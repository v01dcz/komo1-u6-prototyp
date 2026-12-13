# Objednávky ze mlýna

Vít Oleksiak, KOMO1 – Ú6

Když jedu pro mouku do Jihlavy, beru ji i rodině a známým. Objednávky mi chodily přes WhatsApp a přepisoval jsem je do Excelu. Když někdo změnil množství, musel jsem dohledat zprávu a opravit tabulku.

V tomhle prototypu si každý upraví svou objednávku sám. Po uzávěrce mám jeden seznam pro mlýn a při rozvozu vidím, co komu předat.

## Spuštění

Stačí Node.js 20 nebo novější. Ve složce projektu spusťte `npm start` a v prohlížeči otevřete [http://127.0.0.1:4616](http://127.0.0.1:4616/).

Při prvním spuštění se přihlaste jako organizátor. Zatím není otevřené žádné kolo. Objednávky se ukládají do `.data/objednavky.json` a zůstanou tam i po restartu.

| Ukázkový účet | Heslo |
| --- | --- |
| Organizátor | `mlyn` |
| Jana | `zrno` |
| Marek | `klas` |

V běžném okně zůstaňte přihlášení jako organizátor. V anonymním okně se přihlaste jako Jana nebo Marek. Po odeslání objednávky stačí u organizátora obnovit stránku.

## Jak si vyzkoušet jeden nákup

1. Zadejte název kola, místo a čas výdeje. Uzávěrku nastavte třeba za pět minut, výdej až po ní. Klikněte na **Připravit kolo** a potom na **Otevřít objednávání**.
2. Za Janu i za Marka objednejte po dvou baleních hladké mouky po 5 kg. Pak u Marka zvolte **Upravit objednávku**, přidejte třetí balení a objednávku znovu odešlete.
3. Po uzávěrce klikněte jako organizátor na **Uzavřít kolo**. V souhrnu by mělo být **5 balení, 25 kg a 600 Kč**. Seznam pro mlýn si můžete stáhnout jako CSV bez jmen.
4. Zkuste, co se stane, když v mlýně jedno balení chybí. U Marka zadejte jedno nedostupné balení a změnu uložte. Pak zvolte **Označit jako objednané** a **Zpřístupnit výdej**. Marek uvidí dvě balení za 240 Kč. Janina objednávka se nezmění.
5. U Jany klikněte na **Potvrdit předání**. U její objednávky se uloží čas předání. Markova zatím čeká na vyzvednutí.

Pokud chybí celá objednávka, předání nejde potvrdit. V takovém případě dám odběrateli vědět osobně. Stejně řeším i domluvu rozvozu. Platby jsou mimo rozsah projektu.

Prototyp jsem vytvořil s pomocí Codexu. Účty a ceny jsou ukázkové.
