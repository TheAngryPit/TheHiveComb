import json,unittest
from unittest.mock import patch
import gemma

class FakeTokenizer:
    def apply_chat_template(self,messages,**kwargs):
        self.messages,self.kwargs=messages,kwargs
        return 'prompt'

class AdapterTest(unittest.TestCase):
    def test_required_call_rejects_prose(self):
        for choice in ['required', {'type':'function','function':{'name':'check_number'}}]:
            with self.assertRaisesRegex(ValueError,'Required tool call'):
                gemma.parse_response('Done.',[self.tool],choice)

    def setUp(self):
        self.tokenizer=FakeTokenizer()
        self.patch=patch.object(gemma,'tokenizer',self.tokenizer)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.tool={'type':'function','function':{'name':'check_number','description':'Find order','parameters':{'type':'object','properties':{'number':{'type':'string'}}}}}
    def test_native_template_receives_tools_and_decoded_arguments(self):
        messages=[{'role':'user','content':'look up'}, {'role':'assistant','content':None,'tool_calls':[{'id':'one','type':'function','function':{'name':'check_number','arguments':'{"number":"123"}'}}]}, {'role':'tool','tool_call_id':'one','content':'ready'}]
        prompt,defs,choice=gemma.make_prompt({'messages':messages,'tools':[self.tool]})
        self.assertEqual(self.tokenizer.messages[1]['tool_calls'][0]['function']['arguments'],{'number':'123'})
        self.assertEqual(messages[1]['tool_calls'][0]['function']['arguments'],'{"number":"123"}')
        self.assertEqual(self.tokenizer.kwargs['tools'],[self.tool])
        self.assertTrue(prompt.endswith('<turn|>\n<|turn>model\n'))
    def test_native_gemma_tool_call_parsed_and_bound_to_advertised_tool(self):
        message,reason=gemma.parse_response('<|tool_call>call:check_number{number:<|"|>123<|"|>}<tool_call|>',[self.tool],'auto')
        self.assertEqual(reason,'tool_calls')
        self.assertEqual(json.loads(message['tool_calls'][0]['function']['arguments']),{'number':'123'})
        text='<|tool_call>call:other{number:<|"|>123<|"|>}<tool_call|>'
        self.assertEqual(gemma.parse_response(text,[self.tool],'auto')[0]['content'],text)
    def test_preserves_model_text(self):
        text='```json\n{"x":1}\n```'
        self.assertEqual(gemma.parse_response(text,[self.tool],'auto')[0]['content'],text)
    def test_none_removes_tools(self):
        gemma.make_prompt({'messages':[{'role':'user','content':'hello'}],'tools':[self.tool],'tool_choice':'none'})
        self.assertIsNone(self.tokenizer.kwargs['tools'])
if __name__=='__main__':unittest.main()
