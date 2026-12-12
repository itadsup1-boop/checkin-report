Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File ""C:\Users\ADMIN\Downloads\telegramReport\telegramReport\scripts\windows\start.ps1""", 0, False
Set WshShell = Nothing
