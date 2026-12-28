// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Election
/// @notice One contract per election: a fixed candidate list, a voter register
///         that is frozen when voting opens, and one ballot per registered address.
/// @dev Ballots are not secret: the address -> candidate choice is visible to
///      anyone who can read the chain. Use pseudonymous addresses.
contract Election {
    enum Phase {
        Setup,
        Voting,
        Closed
    }

    struct Candidate {
        string name;
        uint256 votes;
    }

    uint256 public constant MAX_CANDIDATES = 20;
    uint256 public constant MAX_BATCH = 200;
    uint256 public constant MIN_DURATION = 1 minutes;
    uint256 public constant MAX_DURATION = 90 days;

    address public immutable admin;
    string public title;

    uint256 public opensAt;
    uint256 public closesAt;
    uint256 public registeredCount;
    uint256 public ballotsCast;
    bool private closedByAdmin;

    Candidate[] private candidates;
    mapping(bytes32 => bool) private nameTaken;
    mapping(address => bool) public isRegistered;
    mapping(address => bool) public hasVoted;

    event CandidateAdded(uint256 indexed id, string name);
    event VotersRegistered(uint256 added, uint256 total);
    event VotingOpened(uint256 opensAt, uint256 closesAt);
    event BallotCast(address indexed voter, uint256 indexed candidateId, uint256 ballotNumber);
    event VotingClosed(uint256 at, uint256 ballotsCast);

    error NotAdmin();
    error WrongPhase(Phase current);
    error BadName();
    error DuplicateCandidate();
    error TooManyCandidates();
    error BatchTooLarge();
    error ZeroAddress();
    error NeedTwoCandidates();
    error NoVoters();
    error BadDuration();
    error NotRegistered();
    error AlreadyVoted();
    error UnknownCandidate();
    error CannotCloseEarly();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier inPhase(Phase required) {
        Phase current = phase();
        if (current != required) revert WrongPhase(current);
        _;
    }

    constructor(string memory title_) {
        uint256 length = bytes(title_).length;
        if (length == 0 || length > 120) revert BadName();
        admin = msg.sender;
        title = title_;
    }

    /// @notice Current phase. Voting closes by itself once `closesAt` has passed.
    function phase() public view returns (Phase) {
        if (opensAt == 0) return Phase.Setup;
        if (closedByAdmin || block.timestamp >= closesAt) return Phase.Closed;
        return Phase.Voting;
    }

    function addCandidate(string calldata name) external onlyAdmin inPhase(Phase.Setup) {
        uint256 length = bytes(name).length;
        if (length == 0 || length > 80) revert BadName();
        if (candidates.length >= MAX_CANDIDATES) revert TooManyCandidates();
        bytes32 key = keccak256(bytes(name));
        if (nameTaken[key]) revert DuplicateCandidate();
        nameTaken[key] = true;
        candidates.push(Candidate(name, 0));
        emit CandidateAdded(candidates.length - 1, name);
    }

    /// @notice Add voters. Only possible before voting opens, so the register
    ///         cannot be padded after ballots start arriving.
    function registerVoters(address[] calldata voters) external onlyAdmin inPhase(Phase.Setup) {
        if (voters.length > MAX_BATCH) revert BatchTooLarge();
        uint256 added;
        for (uint256 i = 0; i < voters.length; ++i) {
            address voter = voters[i];
            if (voter == address(0)) revert ZeroAddress();
            if (!isRegistered[voter]) {
                isRegistered[voter] = true;
                ++added;
            }
        }
        registeredCount += added;
        emit VotersRegistered(added, registeredCount);
    }

    function open(uint256 duration) external onlyAdmin inPhase(Phase.Setup) {
        if (candidates.length < 2) revert NeedTwoCandidates();
        if (registeredCount == 0) revert NoVoters();
        if (duration < MIN_DURATION || duration > MAX_DURATION) revert BadDuration();
        opensAt = block.timestamp;
        closesAt = block.timestamp + duration;
        emit VotingOpened(opensAt, closesAt);
    }

    function vote(uint256 candidateId) external inPhase(Phase.Voting) {
        if (!isRegistered[msg.sender]) revert NotRegistered();
        if (hasVoted[msg.sender]) revert AlreadyVoted();
        if (candidateId >= candidates.length) revert UnknownCandidate();
        hasVoted[msg.sender] = true;
        candidates[candidateId].votes += 1;
        ballotsCast += 1;
        emit BallotCast(msg.sender, candidateId, ballotsCast);
    }

    /// @notice Close before the deadline. Allowed only once every registered
    ///         voter has voted, so the admin cannot stop the count while ahead.
    function close() external onlyAdmin inPhase(Phase.Voting) {
        if (ballotsCast < registeredCount) revert CannotCloseEarly();
        closedByAdmin = true;
        emit VotingClosed(block.timestamp, ballotsCast);
    }

    function candidateCount() external view returns (uint256) {
        return candidates.length;
    }

    function getCandidates() external view returns (Candidate[] memory) {
        return candidates;
    }

    /// @notice Ids of every candidate with the highest vote count (ties included).
    ///         Empty when nobody voted.
    function winners() external view inPhase(Phase.Closed) returns (uint256[] memory ids) {
        uint256 best;
        uint256 count;
        uint256 total = candidates.length;
        for (uint256 i = 0; i < total; ++i) {
            uint256 v = candidates[i].votes;
            if (v > best) {
                best = v;
                count = 1;
            } else if (v == best && v != 0) {
                ++count;
            }
        }
        ids = new uint256[](count);
        uint256 next;
        for (uint256 i = 0; i < total && next < count; ++i) {
            if (candidates[i].votes == best) ids[next++] = i;
        }
    }
}
