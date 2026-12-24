# JDIHN ILDIS Mediator

This context is the mediator that receives JDIHN peraturan and publishes them into ILDIS.

## Language

**JDIHN**:
The upstream legal-document hub that pushes peraturan to the mediator.
_Avoid_: hub, partner, forwarder

**ILDIS**:
JDIH Kemenkum, the system that stores published peraturan, lampiran, and abstrak.
_Avoid_: JDIH, Kemenkum app

**Mediator**:
The process that accepts a JDIHN peraturan and writes the matching published ILDIS peraturan.
_Avoid_: forwarder

**Peraturan**:
A legal instrument identified in JDIHN and published in ILDIS.
_Avoid_: document, event, row

**Dokumen**:
A PDF stored in ILDIS `common/dokumen` for a peraturan.
_Avoid_: file, PDF, download

**Lampiran**:
The ILDIS attachment of a peraturan, pointing at a dokumen.
_Avoid_: attachment, PDF, download

**Abstrak**:
The abstract PDF of a peraturan, stored as a dokumen and recorded on the ILDIS peraturan.
_Avoid_: abstract file, summary PDF

**Jenis**:
The JDIHN type name of a peraturan.
_Avoid_: document type, category, mapper key

**Mapper**:
The operator-edited translation from a **jenis** to an ILDIS `document_type` id.
_Avoid_: allow list, type map, config
