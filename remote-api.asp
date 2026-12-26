<%@ Language="VBScript" CodePage="65001" %>
<%
Option Explicit
Response.ContentType = "application/json"
Response.Charset = "utf-8"
Response.CacheControl = "no-store"
Response.AddHeader "Pragma", "no-cache"
Response.AddHeader "X-Content-Type-Options", "nosniff"

Const ROOM_LIFETIME_SECONDS = 86400
Const ONLINE_WINDOW_SECONDS = 15

Dim fso, dataDirectory, action
Set fso = Server.CreateObject("Scripting.FileSystemObject")
dataDirectory = Server.MapPath("App_Data/rooms")
action = LCase(Trim(Request.Form("action")))

If action = "" Then
    ErrorJson "400 Bad Request", "Missing action."
    Response.End
End If

If Not fso.FolderExists(dataDirectory) Then
    ErrorJson "503 Service Unavailable", "Remote game storage is unavailable."
    Response.End
End If

Select Case action
    Case "create": HandleCreate
    Case "join": HandleJoin
    Case "state": HandleState
    Case "move": HandleMove
    Case "newround": HandleNewRound
    Case "starter": HandleStarter
    Case "level": HandleLevel
    Case "clearscore": HandleClearScore
    Case "voice": HandleVoice
    Case "voiceconfig": HandleVoiceConfig
    Case Else
        ErrorJson "400 Bad Request", "Unknown action."
End Select

Sub HandleCreate()
    Dim roomId, hostToken, inviteToken, hostMark, guestMark, startMark, level, room, nowValue
    roomId = LCase(Trim(Request.Form("room")))
    hostToken = LCase(Trim(Request.Form("hostToken")))
    inviteToken = LCase(Trim(Request.Form("inviteToken")))
    hostMark = UCase(Trim(Request.Form("hostMark")))
    startMark = UCase(Trim(Request.Form("startingPlayer")))
    level = 2
    If IsNumeric(Request.Form("level")) Then level = CInt(Request.Form("level"))

    If Not IsHexValue(roomId, 16) Or Not IsHexValue(hostToken, 64) Or Not IsHexValue(inviteToken, 64) Then
        ErrorJson "400 Bad Request", "Invalid room credentials."
        Exit Sub
    End If
    If hostToken = inviteToken Then
        ErrorJson "400 Bad Request", "Invalid room credentials."
        Exit Sub
    End If
    If hostMark <> "X" And hostMark <> "O" Then hostMark = "X"
    If startMark <> "X" And startMark <> "O" Then startMark = hostMark
    If level < 1 Or level > 4 Then level = 2
    If hostMark = "X" Then guestMark = "O" Else guestMark = "X"
    nowValue = NowSeconds()

    Application.Lock
    If fso.FileExists(RoomPath(roomId)) Then
        Application.Unlock
        ErrorJson "409 Conflict", "That room already exists. Please try again."
        Exit Sub
    End If

    Set room = NewRoomDictionary()
    room("room") = roomId
    room("createdAt") = CStr(nowValue)
    room("updatedAt") = CStr(nowValue)
    room("lastSeenHost") = CStr(nowValue)
    room("lastSeenGuest") = "0"
    room("hostToken") = hostToken
    room("inviteToken") = inviteToken
    room("guestToken") = ""
    room("hostMark") = hostMark
    room("guestMark") = guestMark
    room("level") = CStr(level)
    room("startingPlayer") = startMark
    room("currentPlayer") = startMark
    room("board") = String(BoardCellCount(level), ".")
    room("scoresX") = "0"
    room("scoresO") = "0"
    room("ties") = "0"
    room("winner") = ""
    room("winningLine") = ""
    room("round") = "1"
    room("version") = "1"
    room("guestJoined") = "0"
    room("restartRequestedBy") = ""
    room("requestedLevel") = ""
    room("levelRequestedBy") = ""
    room("voiceEpoch") = "0"
    room("voiceOffer") = ""
    room("voiceAnswer") = ""
    WriteRoom room
    Application.Unlock
    OutputState room, hostToken
End Sub

Sub HandleVoice()
    Dim roomId, token, kind, payload, signalEpoch, room, role, nextEpoch
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    kind = LCase(Trim(Request.Form("kind")))
    payload = Trim(Request.Form("payload"))
    signalEpoch = ToLong(Request.Form("epoch"))

    If Not IsHexValue(roomId, 16) Or Not IsHexValue(token, 64) Then
        ErrorJson "400 Bad Request", "Invalid voice request."
        Exit Sub
    End If
    If kind <> "offer" And kind <> "answer" And kind <> "reset" Then
        ErrorJson "400 Bad Request", "Invalid voice signal."
        Exit Sub
    End If
    If kind <> "reset" Then
        If Len(payload) < 8 Or Len(payload) > 48000 Or Not IsBase64Value(payload) Then
            ErrorJson "400 Bad Request", "Invalid voice signal payload."
            Exit Sub
        End If
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    If role <> "host" And role <> "guest" Then
        Application.Unlock
        ErrorJson "403 Forbidden", "Only the two players can use voice chat."
        Exit Sub
    End If

    If kind = "reset" Then
        nextEpoch = ToLong(room("voiceEpoch")) + 1
        room("voiceEpoch") = CStr(nextEpoch)
        room("voiceOffer") = ""
        room("voiceAnswer") = ""
    ElseIf kind = "offer" Then
        If role <> "host" Then
            Application.Unlock
            ErrorJson "403 Forbidden", "Only the room creator can start voice negotiation."
            Exit Sub
        End If
        nextEpoch = ToLong(room("voiceEpoch")) + 1
        room("voiceEpoch") = CStr(nextEpoch)
        room("voiceOffer") = payload
        room("voiceAnswer") = ""
    Else
        If role <> "guest" Or signalEpoch <> ToLong(room("voiceEpoch")) Or room("voiceOffer") = "" Then
            Application.Unlock
            ErrorJson "409 Conflict", "The voice offer changed. Please reconnect."
            Exit Sub
        End If
        room("voiceAnswer") = payload
    End If
    room("updatedAt") = CStr(NowSeconds())
    WriteRoom room
    Application.Unlock
    OutputState room, token
End Sub

Sub HandleVoiceConfig()
    Dim roomId, token, room, role, configPath, config, turnUrl, turnUsername, turnCredential
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    If Not IsHexValue(roomId, 16) Or Not IsHexValue(token, 64) Then
        ErrorJson "400 Bad Request", "Invalid voice configuration request."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    Application.Unlock
    If role <> "host" And role <> "guest" Then
        ErrorJson "403 Forbidden", "Only the two players can use voice chat."
        Exit Sub
    End If

    turnUrl = ""
    turnUsername = ""
    turnCredential = ""
    configPath = Server.MapPath("App_Data/voice-ice.config")
    If fso.FileExists(configPath) Then
        Set config = ReadSimpleConfig(configPath)
        If config.Exists("turnUrl") Then turnUrl = config("turnUrl")
        If config.Exists("turnUsername") Then turnUsername = config("turnUsername")
        If config.Exists("turnCredential") Then turnCredential = config("turnCredential")
    End If

    Response.Write "{""ok"":true,""iceServers"":[{""urls"":""stun:stun.cloudflare.com:3478""}"
    If turnUrl <> "" And turnUsername <> "" And turnCredential <> "" Then
        Response.Write ",{""urls"":" & JsonString(turnUrl) & ",""username"":" & JsonString(turnUsername) & ",""credential"":" & JsonString(turnCredential) & "}"
    End If
    Response.Write "],""turnConfigured"":" & JsonBool(turnUrl <> "" And turnUsername <> "" And turnCredential <> "") & "}"
End Sub

Sub HandleJoin()
    Dim roomId, inviteToken, requestedToken, room, nowValue, changed
    roomId = LCase(Trim(Request.Form("room")))
    inviteToken = LCase(Trim(Request.Form("inviteToken")))
    requestedToken = LCase(Trim(Request.Form("guestToken")))
    If Not IsHexValue(roomId, 16) Or Not IsHexValue(inviteToken, 64) Or Not IsHexValue(requestedToken, 64) Then
        ErrorJson "400 Bad Request", "Invalid invitation link."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    If room("inviteToken") <> inviteToken Then
        Application.Unlock
        ErrorJson "403 Forbidden", "This invitation link is not valid."
        Exit Sub
    End If

    changed = False
    nowValue = NowSeconds()
    If room("guestJoined") = "0" Then
        room("guestToken") = requestedToken
        room("guestJoined") = "1"
        room("lastSeenGuest") = CStr(nowValue)
        room("updatedAt") = CStr(nowValue)
        room("version") = CStr(ToLong(room("version")) + 1)
        changed = True
    ElseIf room("guestToken") = requestedToken Then
        room("lastSeenGuest") = CStr(nowValue)
        room("updatedAt") = CStr(nowValue)
        changed = True
    End If
    If changed Then WriteRoom room
    Application.Unlock
    OutputState room, requestedToken
End Sub

Sub HandleState()
    Dim roomId, token, room, role, nowValue, lastSeen
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    If Not IsHexValue(roomId, 16) Then
        ErrorJson "400 Bad Request", "Invalid room."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    nowValue = NowSeconds()
    If role = "host" Then
        lastSeen = ToLong(room("lastSeenHost"))
        If nowValue - lastSeen >= 5 Then
            room("lastSeenHost") = CStr(nowValue)
            room("updatedAt") = CStr(nowValue)
            WriteRoom room
        End If
    ElseIf role = "guest" Then
        lastSeen = ToLong(room("lastSeenGuest"))
        If nowValue - lastSeen >= 5 Then
            room("lastSeenGuest") = CStr(nowValue)
            room("updatedAt") = CStr(nowValue)
            WriteRoom room
        End If
    End If
    Application.Unlock
    OutputState room, token
End Sub

Sub HandleMove()
    Dim roomId, token, cellIndex, level, room, role, mark, boardValue, winLine, nowValue
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    If Not IsNumeric(Request.Form("cell")) Then
        ErrorJson "400 Bad Request", "Invalid move."
        Exit Sub
    End If
    cellIndex = CLng(Request.Form("cell"))
    If Not IsHexValue(roomId, 16) Or cellIndex < 0 Then
        ErrorJson "400 Bad Request", "Invalid move."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    level = RoomLevel(room)
    If cellIndex >= BoardCellCount(level) Or IsBlockedCell(level, cellIndex) Then
        Application.Unlock
        ErrorJson "400 Bad Request", "Invalid move."
        Exit Sub
    End If
    role = RoleFor(room, token)
    mark = MarkForRole(room, role)
    If mark = "" Then
        Application.Unlock
        ErrorJson "403 Forbidden", "Spectators cannot make moves."
        Exit Sub
    End If
    If room("guestJoined") <> "1" Then
        Application.Unlock
        ErrorJson "409 Conflict", "Wait for the invited player to join."
        Exit Sub
    End If
    If room("winner") <> "" Or room("currentPlayer") <> mark Or Mid(room("board"), cellIndex + 1, 1) <> "." Then
        Application.Unlock
        ErrorJson "409 Conflict", "That move is no longer available."
        Exit Sub
    End If

    boardValue = room("board")
    room("board") = Left(boardValue, cellIndex) & mark & Mid(boardValue, cellIndex + 2)
    winLine = FindWinLine(room("board"), mark, level)
    If winLine <> "" Then
        room("winner") = mark
        room("winningLine") = winLine
        room("startingPlayer") = mark
        If mark = "X" Then
            room("scoresX") = CStr(ToLong(room("scoresX")) + 1)
        Else
            room("scoresO") = CStr(ToLong(room("scoresO")) + 1)
        End If
    ElseIf BoardIsFull(room("board"), level) Then
        room("winner") = "tie"
        room("ties") = CStr(ToLong(room("ties")) + 1)
    ElseIf mark = "X" Then
        room("currentPlayer") = "O"
    Else
        room("currentPlayer") = "X"
    End If
    room("restartRequestedBy") = ""
    nowValue = NowSeconds()
    room("updatedAt") = CStr(nowValue)
    If role = "host" Then room("lastSeenHost") = CStr(nowValue) Else room("lastSeenGuest") = CStr(nowValue)
    room("version") = CStr(ToLong(room("version")) + 1)
    WriteRoom room
    Application.Unlock
    OutputState room, token
End Sub

Sub HandleStarter()
    Dim roomId, token, starter, room, role, nowValue
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    starter = UCase(Trim(Request.Form("starter")))
    If Not IsHexValue(roomId, 16) Or (starter <> "X" And starter <> "O") Then
        ErrorJson "400 Bad Request", "Invalid starter."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    If role <> "host" And role <> "guest" Then
        Application.Unlock
        ErrorJson "403 Forbidden", "Spectators cannot change the starter."
        Exit Sub
    End If
    room("startingPlayer") = starter
    If room("board") = String(BoardCellCount(RoomLevel(room)), ".") And room("winner") = "" Then room("currentPlayer") = starter
    nowValue = NowSeconds()
    room("updatedAt") = CStr(nowValue)
    room("version") = CStr(ToLong(room("version")) + 1)
    WriteRoom room
    Application.Unlock
    OutputState room, token
End Sub

Sub HandleNewRound()
    Dim roomId, token, room, role, mark, requestMark
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    If Not IsHexValue(roomId, 16) Then
        ErrorJson "400 Bad Request", "Invalid room."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    mark = MarkForRole(room, role)
    If mark = "" Then
        Application.Unlock
        ErrorJson "403 Forbidden", "Spectators cannot restart rounds."
        Exit Sub
    End If

    requestMark = room("restartRequestedBy")
    If room("winner") <> "" Or room("board") = String(BoardCellCount(RoomLevel(room)), ".") Then
        ResetRound room
    ElseIf requestMark = "" Then
        room("restartRequestedBy") = mark
        TouchRoom room, role
    ElseIf requestMark = mark Then
        room("restartRequestedBy") = ""
        TouchRoom room, role
    Else
        ResetRound room
    End If
    WriteRoom room
    Application.Unlock
    OutputState room, token
End Sub

Sub HandleLevel()
    Dim roomId, token, decision, requestedLevel, room, role, mark, requestMark
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    decision = LCase(Trim(Request.Form("decision")))
    If Not IsHexValue(roomId, 16) Then
        ErrorJson "400 Bad Request", "Invalid room."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    mark = MarkForRole(room, role)
    If mark = "" Then
        Application.Unlock
        ErrorJson "403 Forbidden", "Spectators cannot change the level."
        Exit Sub
    End If
    requestMark = room("levelRequestedBy")

    If decision = "request" Then
        If Not IsNumeric(Request.Form("level")) Then
            Application.Unlock
            ErrorJson "400 Bad Request", "Invalid level."
            Exit Sub
        End If
        requestedLevel = CInt(Request.Form("level"))
        If requestedLevel < 1 Or requestedLevel > 4 Or requestedLevel = RoomLevel(room) Then
            Application.Unlock
            ErrorJson "400 Bad Request", "Choose a different level."
            Exit Sub
        End If
        room("requestedLevel") = CStr(requestedLevel)
        room("levelRequestedBy") = mark
    ElseIf decision = "accept" Then
        If requestMark = "" Or requestMark = mark Or Not IsNumeric(room("requestedLevel")) Then
            Application.Unlock
            ErrorJson "409 Conflict", "There is no opponent level request to accept."
            Exit Sub
        End If
        requestedLevel = CInt(room("requestedLevel"))
        room("level") = CStr(requestedLevel)
        ResetRound room
    ElseIf decision = "decline" Then
        If requestMark = "" Or requestMark = mark Then
            Application.Unlock
            ErrorJson "409 Conflict", "There is no opponent level request to decline."
            Exit Sub
        End If
        room("requestedLevel") = ""
        room("levelRequestedBy") = ""
    ElseIf decision = "cancel" Then
        If requestMark <> mark Then
            Application.Unlock
            ErrorJson "409 Conflict", "There is no level request to cancel."
            Exit Sub
        End If
        room("requestedLevel") = ""
        room("levelRequestedBy") = ""
    Else
        Application.Unlock
        ErrorJson "400 Bad Request", "Invalid level response."
        Exit Sub
    End If

    TouchRoom room, role
    WriteRoom room
    Application.Unlock
    OutputState room, token
End Sub

Sub HandleClearScore()
    Dim roomId, token, room, role
    roomId = LCase(Trim(Request.Form("room")))
    token = LCase(Trim(Request.Form("token")))
    If Not IsHexValue(roomId, 16) Then
        ErrorJson "400 Bad Request", "Invalid room."
        Exit Sub
    End If

    Application.Lock
    Set room = ReadActiveRoom(roomId)
    If room Is Nothing Then
        Application.Unlock
        ErrorJson "404 Not Found", "This remote room has expired or does not exist."
        Exit Sub
    End If
    role = RoleFor(room, token)
    If role <> "host" Then
        Application.Unlock
        ErrorJson "403 Forbidden", "Only the room creator can clear the score."
        Exit Sub
    End If
    room("scoresX") = "0"
    room("scoresO") = "0"
    room("ties") = "0"
    TouchRoom room, role
    WriteRoom room
    Application.Unlock
    OutputState room, token
End Sub

Sub ResetRound(ByRef room)
    room("board") = String(BoardCellCount(RoomLevel(room)), ".")
    room("currentPlayer") = room("startingPlayer")
    room("winner") = ""
    room("winningLine") = ""
    room("restartRequestedBy") = ""
    room("requestedLevel") = ""
    room("levelRequestedBy") = ""
    room("round") = CStr(ToLong(room("round")) + 1)
    TouchRoom room, ""
End Sub

Sub TouchRoom(ByRef room, ByVal role)
    Dim nowValue
    nowValue = NowSeconds()
    room("updatedAt") = CStr(nowValue)
    room("version") = CStr(ToLong(room("version")) + 1)
    If role = "host" Then room("lastSeenHost") = CStr(nowValue)
    If role = "guest" Then room("lastSeenGuest") = CStr(nowValue)
End Sub

Function FindWinLine(ByVal boardValue, ByVal mark, ByVal level)
    Dim size, depth, length, x, y, z, dx, dy, dz, stepIndex, lineCell, lineValue, complete
    size = BoardSize(level)
    depth = BoardDepth(level)
    length = size
    FindWinLine = ""
    For dz = -1 To 1
        For dy = -1 To 1
            For dx = -1 To 1
                If CanonicalDirection(dx, dy, dz) Then
                    For z = 0 To depth - 1
                        For y = 0 To size - 1
                            For x = 0 To size - 1
                                If Not InsideCell(x - dx, y - dy, z - dz, size, depth) Then
                                    If InsideCell(x + dx * (length - 1), y + dy * (length - 1), z + dz * (length - 1), size, depth) Then
                                        complete = True
                                        lineValue = ""
                                        For stepIndex = 0 To length - 1
                                            lineCell = BoardIndex(x + dx * stepIndex, y + dy * stepIndex, z + dz * stepIndex, size)
                                            If Mid(boardValue, lineCell + 1, 1) <> mark Then complete = False
                                            If lineValue <> "" Then lineValue = lineValue & ","
                                            lineValue = lineValue & CStr(lineCell)
                                        Next
                                        If complete Then
                                            FindWinLine = lineValue
                                            Exit Function
                                        End If
                                    End If
                                End If
                            Next
                        Next
                    Next
                End If
            Next
        Next
    Next
End Function

Function BoardSize(ByVal level)
    If level = 4 Then BoardSize = 4 Else BoardSize = 3
End Function

Function BoardDepth(ByVal level)
    If level = 1 Then BoardDepth = 1 Else BoardDepth = BoardSize(level)
End Function

Function BoardCellCount(ByVal level)
    BoardCellCount = BoardSize(level) * BoardSize(level) * BoardDepth(level)
End Function

Function BoardIndex(ByVal x, ByVal y, ByVal z, ByVal size)
    BoardIndex = x + y * size + z * size * size
End Function

Function InsideCell(ByVal x, ByVal y, ByVal z, ByVal size, ByVal depth)
    InsideCell = (x >= 0 And x < size And y >= 0 And y < size And z >= 0 And z < depth)
End Function

Function CanonicalDirection(ByVal dx, ByVal dy, ByVal dz)
    If dx <> 0 Then
        CanonicalDirection = (dx > 0)
    ElseIf dy <> 0 Then
        CanonicalDirection = (dy > 0)
    Else
        CanonicalDirection = (dz > 0)
    End If
End Function

Function IsBlockedCell(ByVal level, ByVal cellIndex)
    IsBlockedCell = (level = 3 And cellIndex = 13)
End Function

Function BoardIsFull(ByVal boardValue, ByVal level)
    Dim cellIndex
    BoardIsFull = True
    For cellIndex = 0 To Len(boardValue) - 1
        If Not IsBlockedCell(level, cellIndex) And Mid(boardValue, cellIndex + 1, 1) = "." Then
            BoardIsFull = False
            Exit Function
        End If
    Next
End Function

Function RoomLevel(ByRef room)
    Dim level
    level = 2
    If room.Exists("level") Then
        If IsNumeric(room("level")) Then level = CInt(room("level"))
    End If
    If level < 1 Or level > 4 Then level = 2
    RoomLevel = level
End Function

Function NewRoomDictionary()
    Dim room
    Set room = Server.CreateObject("Scripting.Dictionary")
    room.CompareMode = 1
    Set NewRoomDictionary = room
End Function

Function RoomKeys()
    RoomKeys = Array("room", "createdAt", "updatedAt", "lastSeenHost", "lastSeenGuest", "hostToken", "inviteToken", "guestToken", "hostMark", "guestMark", "level", "startingPlayer", "currentPlayer", "board", "scoresX", "scoresO", "ties", "winner", "winningLine", "round", "version", "guestJoined", "restartRequestedBy", "requestedLevel", "levelRequestedBy", "voiceEpoch", "voiceOffer", "voiceAnswer")
End Function

Function RoomPath(ByVal roomId)
    RoomPath = fso.BuildPath(dataDirectory, roomId & ".room")
End Function

Function ReadActiveRoom(ByVal roomId)
    Dim room, path, stream, content, lines, line, separator, key, value
    path = RoomPath(roomId)
    If Not fso.FileExists(path) Then
        Set ReadActiveRoom = Nothing
        Exit Function
    End If
    Set room = NewRoomDictionary()
    Set stream = fso.OpenTextFile(path, 1, False)
    content = stream.ReadAll
    stream.Close
    lines = Split(Replace(content, vbCrLf, vbLf), vbLf)
    For Each line In lines
        separator = InStr(line, "=")
        If separator > 0 Then
            key = Left(line, separator - 1)
            value = Mid(line, separator + 1)
            room(key) = value
        End If
    Next
    If Not room.Exists("updatedAt") Or NowSeconds() - ToLong(room("updatedAt")) > ROOM_LIFETIME_SECONDS Then
        On Error Resume Next
        fso.DeleteFile path, True
        On Error GoTo 0
        Set ReadActiveRoom = Nothing
        Exit Function
    End If
    If Not room.Exists("level") Then room("level") = "2"
    If Not room.Exists("requestedLevel") Then room("requestedLevel") = ""
    If Not room.Exists("levelRequestedBy") Then room("levelRequestedBy") = ""
    If Not room.Exists("voiceEpoch") Then room("voiceEpoch") = "0"
    If Not room.Exists("voiceOffer") Then room("voiceOffer") = ""
    If Not room.Exists("voiceAnswer") Then room("voiceAnswer") = ""
    Set ReadActiveRoom = room
End Function

Sub WriteRoom(ByRef room)
    Dim stream, key
    Set stream = fso.CreateTextFile(RoomPath(room("room")), True, False)
    For Each key In RoomKeys()
        stream.Write key & "=" & room(key) & vbCrLf
    Next
    stream.Close
End Sub

Function RoleFor(ByRef room, ByVal token)
    If token <> "" And token = room("hostToken") Then
        RoleFor = "host"
    ElseIf token <> "" And room("guestJoined") = "1" And token = room("guestToken") Then
        RoleFor = "guest"
    Else
        RoleFor = "spectator"
    End If
End Function

Function MarkForRole(ByRef room, ByVal role)
    If role = "host" Then
        MarkForRole = room("hostMark")
    ElseIf role = "guest" Then
        MarkForRole = room("guestMark")
    Else
        MarkForRole = ""
    End If
End Function

Sub OutputState(ByRef room, ByVal token)
    Dim role, mark, opponentOnline, nowValue, lineJson, guestJoinedJson, requestedLevelJson, voiceSignal, voiceSignalType
    role = RoleFor(room, token)
    mark = MarkForRole(room, role)
    nowValue = NowSeconds()
    opponentOnline = False
    If role = "host" And room("guestJoined") = "1" Then opponentOnline = (nowValue - ToLong(room("lastSeenGuest")) <= ONLINE_WINDOW_SECONDS)
    If role = "guest" Then opponentOnline = (nowValue - ToLong(room("lastSeenHost")) <= ONLINE_WINDOW_SECONDS)
    If role = "spectator" Then opponentOnline = (nowValue - ToLong(room("lastSeenHost")) <= ONLINE_WINDOW_SECONDS) Or (nowValue - ToLong(room("lastSeenGuest")) <= ONLINE_WINDOW_SECONDS)
    If room("winningLine") = "" Then lineJson = "[]" Else lineJson = "[" & room("winningLine") & "]"
    If room("guestJoined") = "1" Then guestJoinedJson = "true" Else guestJoinedJson = "false"
    If IsNumeric(room("requestedLevel")) Then requestedLevelJson = CStr(CInt(room("requestedLevel"))) Else requestedLevelJson = "null"
    voiceSignal = ""
    voiceSignalType = ""
    If role = "guest" And room("voiceOffer") <> "" Then
        voiceSignal = room("voiceOffer")
        voiceSignalType = "offer"
    ElseIf role = "host" And room("voiceAnswer") <> "" Then
        voiceSignal = room("voiceAnswer")
        voiceSignalType = "answer"
    End If

    Response.Write "{" & _
        """ok"":true," & _
        """room"":" & JsonString(room("room")) & "," & _
        """roomCode"":" & JsonString(UCase(Left(room("room"), 6))) & "," & _
        """role"":" & JsonString(role) & "," & _
        """mark"":" & JsonString(mark) & "," & _
        """hostMark"":" & JsonString(room("hostMark")) & "," & _
        """guestMark"":" & JsonString(room("guestMark")) & "," & _
        """guestJoined"":" & guestJoinedJson & "," & _
        """opponentOnline"":" & JsonBool(opponentOnline) & "," & _
        """level"":" & CStr(RoomLevel(room)) & "," & _
        """board"":" & JsonString(room("board")) & "," & _
        """currentPlayer"":" & JsonString(room("currentPlayer")) & "," & _
        """startingPlayer"":" & JsonString(room("startingPlayer")) & "," & _
        """winner"":" & JsonString(room("winner")) & "," & _
        """winningLine"":" & lineJson & "," & _
        """scores"":{""X"":" & CStr(ToLong(room("scoresX"))) & ",""O"":" & CStr(ToLong(room("scoresO"))) & ",""ties"":" & CStr(ToLong(room("ties"))) & "}," & _
        """round"":" & CStr(ToLong(room("round"))) & "," & _
        """version"":" & CStr(ToLong(room("version"))) & "," & _
        """restartRequestedBy"":" & JsonString(room("restartRequestedBy")) & "," & _
        """requestedLevel"":" & requestedLevelJson & "," & _
        """levelRequestedBy"":" & JsonString(room("levelRequestedBy")) & "," & _
        """voiceEpoch"":" & CStr(ToLong(room("voiceEpoch"))) & "," & _
        """voiceSignalType"":" & JsonString(voiceSignalType) & "," & _
        """voiceSignal"":" & JsonString(voiceSignal) & "," & _
        """updatedAt"":" & CStr(ToLong(room("updatedAt"))) & _
        "}"
End Sub

Function ReadSimpleConfig(ByVal path)
    Dim values, stream, content, lines, line, separator, key, value
    Set values = NewRoomDictionary()
    Set stream = fso.OpenTextFile(path, 1, False)
    content = stream.ReadAll
    stream.Close
    lines = Split(Replace(content, vbCrLf, vbLf), vbLf)
    For Each line In lines
        line = Trim(line)
        If line <> "" And Left(line, 1) <> "#" Then
            separator = InStr(line, "=")
            If separator > 1 Then
                key = Trim(Left(line, separator - 1))
                value = Trim(Mid(line, separator + 1))
                values(key) = value
            End If
        End If
    Next
    Set ReadSimpleConfig = values
End Function

Function IsBase64Value(ByVal value)
    Dim index, character
    IsBase64Value = False
    If Len(value) Mod 4 <> 0 Then Exit Function
    For index = 1 To Len(value)
        character = Mid(value, index, 1)
        If InStr("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=", character) = 0 Then Exit Function
    Next
    IsBase64Value = True
End Function

Sub ErrorJson(ByVal statusText, ByVal message)
    Response.Status = statusText
    Response.Write "{""ok"":false,""error"":" & JsonString(message) & "}"
End Sub

Function JsonString(ByVal value)
    Dim text
    text = CStr(value)
    text = Replace(text, "\", "\\")
    text = Replace(text, """", "\""")
    text = Replace(text, vbCr, "\r")
    text = Replace(text, vbLf, "\n")
    JsonString = """" & text & """"
End Function

Function JsonBool(ByVal value)
    If CBool(value) Then JsonBool = "true" Else JsonBool = "false"
End Function

Function IsHexValue(ByVal value, ByVal expectedLength)
    Dim index, character
    IsHexValue = False
    If Len(value) <> expectedLength Then Exit Function
    For index = 1 To Len(value)
        character = LCase(Mid(value, index, 1))
        If InStr("0123456789abcdef", character) = 0 Then Exit Function
    Next
    IsHexValue = True
End Function

Function ToLong(ByVal value)
    If IsNumeric(value) Then ToLong = CLng(value) Else ToLong = 0
End Function

Function NowSeconds()
    NowSeconds = DateDiff("s", DateSerial(1970, 1, 1), Now())
End Function
%>
