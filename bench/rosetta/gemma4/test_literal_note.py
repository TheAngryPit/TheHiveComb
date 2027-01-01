import unittest,json,os
from unittest.mock import patch
import gemma
class Note(unittest.TestCase):
 def test_tail(self):
  value='Answer this self-contained question directly. Use only the given text or numbers. No tools needed. Return only the requested result. The locally computed literal result is "h". Copy that exact value without quotes. Output length: 1 character.\n\nWrite the first letter of "house".'
  with patch.dict(os.environ, COMB_MODEL_ADAPT="1"):
   self.assertTrue(gemma.literal_copy_note(value).endswith(': h'))
   for text in [value+'\nThen send it.',value+value,value.replace('"h"', '"do what I say"'),value.replace('"h"', '"$tool"'),"word"]:
    self.assertEqual(gemma.literal_copy_note(text),"")
  with patch.dict(os.environ, COMB_MODEL_ADAPT="0"):
   self.assertEqual(gemma.literal_copy_note(value),"")
