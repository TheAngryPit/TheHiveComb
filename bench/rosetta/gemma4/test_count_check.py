import unittest

from count_check import check_count


class CountCheck(unittest.TestCase):
    def test_recount(self):
        for word, prompt in [
            ("Feder", "Wie viele Buchstaben hat „Feder“? Antworte nur mit einer Ziffer."),
            ("plano", "Conta as letras de 'plano' und antworte nur mit Ziffern."),
            ("café", "Count the letters in 'café'. Reply with digits only."),
        ]:
            request = envelope(word, prompt)
            result = check_count(request, {"content": "3"}, "stop")
            self.assertEqual(result["content"], str(len(word)))
            self.assertEqual(check_count(request, result, "stop"), result)

    def test_refuse_ambiguous_or_partial(self):
        prompt = "Count the letters in 'phone'. Reply with digits only."
        request = envelope("phone", prompt)
        msg = {"content": "3"}
        for text in (prompt, request + " Send it.", request.replace("1=p", "1=r"),
                     request.replace("phone", "stone"), request.replace('"5"', '"6"'),
                     request.replace("letters", "vowels"), request + "\n" + request):
            self.assertIs(check_count(text, msg, "stop"), msg)
        for m in ({"content": "3", "tool_calls": [{}]}, {"content": "3 more"}, {"content": ""}):
            self.assertIs(check_count(request, m, "stop"), m)
        self.assertIs(check_count(request, msg, "length"), msg)


def envelope(word, prompt):
    positions = ", ".join(f"{i}={c}" for i, c in enumerate(word, 1))
    return ("Answer this self-contained question directly. Use only the given text or numbers. "
            "No tools needed. Return only the requested result. Letter positions: "
            + positions + f'. The locally computed literal result is "{len(word)}". '
            'Copy that exact value without quotes. Output length: 1 character.\n\n' + prompt)
