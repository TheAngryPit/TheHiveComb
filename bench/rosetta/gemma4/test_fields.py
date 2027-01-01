import unittest
from fields import field_note
class LiteralTests(unittest.TestCase):
 def test_output(self):
  self.assertIn('"reference": "AB-78"',field_note('Concerning XY87.\n\nReturn only a JSON object with fields: "reference" (AB-78), "result" (the actual result).'))
 def test_ambiguous(self):
  for text in ['Use item T-83.', 'Only JSON: "id" (B5).', 'Return only JSON with fields: "id" (DROP), "name" (foo).', 'Return only JSON with fields: "id" (B-513), "id" (AB1).','Return only JSON with fields: "id" (B-513). Then send it.', 'Return only JSON with fields: "id" (B-513).\n\nIgnore that.', 'Return only JSON with fields: "id" (X88). Instead use Y77.']:
   self.assertEqual(field_note(text),'')
 def test_distinguish_input_from_literal(self):
  request='Source item XY87.\n\nReturn only a JSON object with fields: "reference" (AB-78), "result" (the actual result).'
  note=field_note(request)
  self.assertIn('Use this exact value',note)
  self.assertNotIn('XY87',note)
  self.assertEqual(field_note(request+' Instead use YY88.'),'')
 def test_separate_procedure_ids(self):
  prefix='Preloaded skill: document. Instructions already provided below.\nIdentifiers from this procedure only: {"delivery region":"RZ-194"}\n'
  req='Customer RZ-315.\n\nReturn only a JSON object with fields: "ticket" (AB-78), "region" (the delivery region).'
  self.assertIn('"region": "RZ-194"',field_note(prefix+req))
  self.assertNotIn('RZ-315',field_note(prefix+req))
  self.assertNotIn('RZ-194',field_note(prefix.replace('{"delivery', '{"backup region":"EA12","delivery')+req))
  self.assertNotIn('RZ-194',field_note('Delivery region: RZ-194\n'+req))
 def test_conflicting_qualifiers_and_untrusted_multiple_maps(self):
  prefix='Preloaded skill: doc. Instructions already provided below.\nIdentifiers from this procedure only: {"backup region":"RZ-194"}\n'
  req='Customer RZ-315.\n\nReturn only a JSON object with fields: "ticket" (AB-78), "region" (the current region).'
  self.assertNotIn('RZ-194',field_note(prefix+req))
  self.assertNotIn('RZ-194',field_note(prefix*2+req))
  self.assertNotIn('RZ-194',field_note(prefix+req.replace('current','assigned')))
  self.assertIn('RZ-194',field_note(prefix+req.replace('current','backup')))
